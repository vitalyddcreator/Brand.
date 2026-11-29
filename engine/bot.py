"""Single-instance private pilot: persistent inbox position, project state, versioned edits and outbox."""
from __future__ import annotations
import json
import logging
import math
import os
import shutil
import sqlite3
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import httpx
from files import MAX_FILE, read_document
import studio

HELP = """Пришлите тему, аудиторию, цель и любые материалы. Отрасль свободная. Текст и документы попадут в бриф выбранной модели при /brief или /go.
 /studio — открыть визуальный редактор
 /brief — уточнить задачу
 /go — собрать презентацию
 /outline — ручная сборка, пример ниже
 /logo — следующее изображение станет логотипом
 /photo 3 — заменить фото на третьем слайде
 /change ваша правка обычными словами
 /edit 3 title Новый заголовок
 /edit 3 body 1 Новый текст первого блока
 /cell 3 2 1 Новое значение ячейки
 /undo — отменить правку
 /remember правило — сохранить личное предпочтение
 /chart 3 2 41.5 — изменить число диаграммы
 /theme ink|plum|ocean — цветовая тема
 /approve — отметить готовность к отправке
 /export — получить оба файла
 /new — начать новый проект
 /projects — список проектов
 /open ID — открыть сохранённый проект
 /delete — удалить все мои локальные данные
 /help — показать команды
Пример ручной сборки:
/outline Тема встречи | Что предстоит решить
Первый вывод | На чём он основан
Следующий шаг | Что нужно сделать"""
KEYBOARD = {"keyboard":[["/brief","/go"],["/logo","/export"],["/undo","/approve"],["/help"]],"resize_keyboard":True}
J = lambda obj: json.dumps(obj, ensure_ascii=False)


def init(db):
    db.executescript("""
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS users(uid INTEGER PRIMARY KEY, prefs TEXT NOT NULL, project TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS archive(uid INTEGER, pid TEXT, project TEXT, PRIMARY KEY(uid,pid));
    CREATE TABLE IF NOT EXISTS versions(uid INTEGER, project TEXT, rev INTEGER, doc TEXT NOT NULL, PRIMARY KEY(uid,project,rev));
    CREATE TABLE IF NOT EXISTS signals(uid INTEGER, kind TEXT, date TEXT);
    CREATE TABLE IF NOT EXISTS cursor(val INTEGER);
    INSERT INTO cursor SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM cursor);
    CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY, uid INTEGER, payload TEXT NOT NULL, tries INTEGER DEFAULT 0, due REAL DEFAULT 0);
    """)
    db.commit()


def fresh():
    return {"id":uuid4().hex, "inputs":[], "photos":[], "logo":None, "pending":None,
            "revision":0, "questions":[], "previous":[]}


def payload(s, prefs):
    return {"inputs":s["inputs"], "questions_already_asked":s["questions"],
            "photo_labels":[p["label"] for p in s["photos"]], "private_style_preferences":prefs}


def dispatch(db, uid, msg, fetch):
    old = db.execute("SELECT prefs,project FROM users WHERE uid=?", (uid,)).fetchone()
    prefs, s = (json.loads(old[0]),json.loads(old[1])) if old else ([],fresh())
    response = []
    def say(message):
        response.append({"text":message})
    def signal(key):
        db.execute("INSERT INTO signals VALUES(?,?,?)",(uid,key,datetime.now(timezone.utc).date().isoformat()))
    def current():
        result=db.execute("SELECT doc FROM versions WHERE uid=? AND project=? AND rev=?",
                          (uid,s["id"],s["revision"])).fetchone()
        if not result:
            raise ValueError("Сначала соберите презентацию через /go или /outline.")
        return json.loads(result[0])
    def deliver(doc, rev, *, rebuild=False):
        folder=studio.ROOT/str(uid)/s["id"]/str(rev)
        if rebuild or not all((folder/file).is_file() for file in ("presentation.pptx","presentation.pdf")):
            folder.parent.mkdir(parents=True,exist_ok=True)
            with tempfile.TemporaryDirectory(dir=folder.parent) as tmp:
                files=studio.export(doc,uid,tmp)
                folder.mkdir(exist_ok=True)
                for file in files:
                    file.replace(folder/file.name)
        response.extend({"file":str(folder/name),"caption":"Версия "+str(rev)} for name in ("presentation.pdf","presentation.pptx"))
    def record(doc, key, append_history=True):
        rev=db.execute("SELECT COALESCE(MAX(rev),0)+1 FROM versions WHERE uid=? AND project=?",
                       (uid,s["id"])).fetchone()[0]
        deliver(doc,rev,rebuild=True)
        if s["revision"] and append_history:
            s["previous"].append(s["revision"])
        db.execute("INSERT INTO versions VALUES(?,?,?,?)",(uid,s["id"],rev,J(doc)))
        s["revision"]=rev
        signal(key)
    def slide_at(doc, raw):
        index=int(raw)
        if index < 1 or index > len(doc["slides"]):
            raise ValueError("Укажите существующий номер слайда.")
        return doc["slides"][index-1]
    text=msg.get("text","").strip()
    if msg.get("voice"):
        voice=msg["voice"]
        if voice.get("duration",181)>180 or voice.get("file_size",0)>MAX_FILE:
            raise ValueError("Голосовое должно быть до 3 минут и 8 МБ.")
        text=studio.transcribe(fetch(voice["file_id"]))
        if s["revision"]:
            text="/change "+text
    words=text.split(maxsplit=1)
    cmd=(words[0].split("@")[0].lower() if words else "")
    arg=words[1] if len(words)>1 else ""
    file=msg.get("document")
    image=msg.get("photo")
    if cmd=="/apply":
        proposal=s.pop("proposal",None)
        if not proposal or proposal["revision"]!=s["revision"]:
            raise ValueError("Сначала предложите правку на текущей версии через /change.")
        cmd,arg=proposal["action"].split(maxsplit=1)
    if cmd in ("/start","/help"):
        say(HELP)
    elif cmd == "/studio":
        url=os.getenv("MINIAPP_URL","")
        if url.startswith("https://"):
            response.append({"text":"Открыть текущую презентацию","studio":url})
        else:
            say("В этой установке доступен чат-редактор. /help показывает команды.")
    elif cmd == "/delete":
        for table in ("users","archive","versions","signals","outbox"):
            db.execute("DELETE FROM "+table+" WHERE uid=?", (uid,))
        shutil.rmtree(studio.ROOT/str(uid),ignore_errors=True)
        return [{"text":"Ваши проекты, файлы, предпочтения и оценки удалены из локального хранилища бота."}]
    elif cmd == "/new":
        s=fresh()
        say("Новый проект. Пришлите тему, для кого презентация и что читатель должен понять или сделать.")
    elif cmd == "/projects":
        rows=db.execute("SELECT project FROM archive WHERE uid=? ORDER BY rowid DESC LIMIT 12",(uid,)).fetchall()
        say("\n".join(x["id"]+"  "+(x["inputs"][0]["text"][:45] if x["inputs"] else "Презентация") for (v,) in rows for x in [json.loads(v)]) or "Пока нет проектов.")
    elif cmd == "/open":
        row=db.execute("SELECT project FROM archive WHERE uid=? AND pid=?",(uid,arg)).fetchone()
        if not row:
            raise ValueError("Проект не найден.")
        s=json.loads(row[0])
        say("Проект открыт.")
    elif cmd == "/change":
        action,question=studio.propose_edit(current(),studio.compact(arg,2000))
        if question:
            say(question+" Пришлите уточнённую команду через /change.")
        else:
            s["proposal"]={"revision":s["revision"],"action":action}
            say("Предлагаемая правка:\n"+action+"\nНажмите /apply либо пришлите новую команду.")
    elif cmd == "/remember":
        if not arg:
            say("После /remember напишите предпочтение, например «Предпочитаю короткие заголовки».")
        else:
            prefs=(prefs+[studio.compact(arg,250)])[-15:]
            say("Сохранил для следующих проектов вашего аккаунта.")
    elif cmd == "/logo" or cmd == "/photo":
        if cmd == "/photo":
            doc=current()
            slide_at(doc,arg)
        s["pending"]="logo" if cmd=="/logo" else "photo:"+arg
        say("Пришлите изображение PNG, JPEG или WebP.")
    elif image or file:
        item=image[-1] if image else file
        if item.get("file_size",0)>MAX_FILE:
            raise ValueError("Для пилота файл должен быть до 8 МБ.")
        name=item.get("file_name","image.jpg")
        is_image=bool(image) or Path(name).suffix.lower() in {".png",".jpg",".jpeg",".webp"}
        data=fetch(item["file_id"])
        if is_image:
            key=studio.save_image(uid,data)
            pending=s.get("pending")
            if pending=="logo":
                if s["revision"]:
                    doc=current()
                    doc["logo"]=key
                    record(doc,"logo")
                s["logo"]=key
                say("Логотип принят.")
            elif pending and pending.startswith("photo:"):
                doc=current()
                target=slide_at(doc,pending[6:])
                if target["layout"] in {"table","chart"}:
                    raise ValueError("Смена композиции уберёт числовые данные. Выберите другой слайд.")
                target.update(layout="photo",photo=key)
                record(doc,"photo")
            else:
                if len(s["photos"])>=12:
                    raise ValueError("До 12 исходных фотографий на проект.")
                s["photos"].append({"key":key,"label":(msg.get("caption") or name)[:200]})
                say("Фото добавлено в проект. Для логотипа используйте /logo перед загрузкой.")
            s["pending"]=None
        else:
            content=read_document(name,data)
            add_input(s,name,content)
            say("Материал добавлен в бриф.")
    elif cmd == "/brief":
        if not s["inputs"]:
            say("Для кого презентация, какая тема и что аудитория должна решить?")
        else:
            s["questions"]=studio.brief_questions(payload(s,prefs))
            say(("\n".join(s["questions"])+"\nОтветьте сообщением или пропустите через /go.") if s["questions"] else "Материалов достаточно. Нажмите /go.")
    elif cmd in ("/go","/outline"):
        if cmd == "/go":
            if not s["inputs"]:
                raise ValueError("Пришлите тему и цель.")
            doc=studio.author(payload(s,prefs),[p["key"] for p in s["photos"]])
        else:
            doc=studio.manual(arg)
        doc["logo"]=s["logo"]
        record(doc,"generated")
    elif cmd == "/edit":
        slide,field,rest=arg.split(maxsplit=2)
        doc=current()
        page=slide_at(doc,slide)
        if field=="title":
            page["title"]=studio.compact(rest,105)
        elif field=="body":
            pos,value=rest.split(maxsplit=1)
            i=int(pos)-1
            if not 0<=i<len(page["blocks"]):
                raise ValueError("Номер блока отсутствует.")
            page["blocks"][i]=studio.compact(value,155)
        else:
            raise ValueError("Доступны поля title и body.")
        record(doc,"edit_"+field)
    elif cmd == "/cell":
        slide,r,c,value=arg.split(maxsplit=3)
        doc=current()
        rows=slide_at(doc,slide).get("rows",[])
        ri,ci=int(r)-1,int(c)-1
        if not (0<=ri<len(rows) and 0<=ci<len(rows[ri])):
            raise ValueError("Ячейка отсутствует.")
        rows[ri][ci]=studio.compact(value,45)
        record(doc,"edit_cell")
    elif cmd=="/chart":
        slide,point,raw=arg.split(maxsplit=2)
        doc=current()
        series=slide_at(doc,slide).get("series",[])
        pi=int(point)-1
        num=float(raw.replace(",","."))
        if not 0<=pi<len(series) or not math.isfinite(num):
            raise ValueError("Проверьте номер точки и значение.")
        series[pi][1]=int(num) if num.is_integer() else num
        record(doc,"edit_chart")
    elif cmd=="/undo":
        if not s["previous"]:
            raise ValueError("Нет предыдущей версии.")
        s["revision"]=s["previous"].pop()
        doc=current()
        s["logo"]=doc.get("logo")
        deliver(doc,s["revision"])
        signal("undo")
    elif cmd=="/theme":
        if arg not in studio.THEMES:
            raise ValueError("Выберите ink, plum или ocean.")
        doc=current()
        doc["theme"]=arg
        record(doc,"theme")
    elif cmd=="/approve":
        current()
        say("Отмечено: готово к отправке.")
        signal("approved")
    elif cmd=="/export":
        deliver(current(),s["revision"])
    elif text and not cmd.startswith("/"):
        add_input(s,"Сообщение",studio.compact(text,8000))
        say("Записал. Добавьте материалы, нажмите /brief для уточнений или /go для сборки.")
    else:
        say(HELP)
    db.execute("INSERT OR REPLACE INTO archive VALUES(?,?,?)",(uid,s["id"],J(s)))
    db.execute("INSERT INTO users VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET prefs=excluded.prefs,project=excluded.project",(uid,J(prefs),J(s)))
    return response


def add_input(s, name, value):
    if sum(len(v["text"]) for v in s["inputs"])+len(value)>36000 or len(s["inputs"])>=30:
        raise ValueError("Бриф заполнен. Начните новый проект или соберите текущий.")
    s["inputs"].append({"source":str(name)[:160],"text":value})


class Telegram:
    def __init__(self, token):
        self.token=token
        self.http=httpx.Client(timeout=45)
    def call(self, method, data, files=None):
        result=self.http.post("https://api.telegram.org/bot"+self.token+"/"+method,
                              data=data if files else None, json=None if files else data, files=files)
        result.raise_for_status()
        payload=result.json()
        if not payload["ok"]:
            raise RuntimeError("Ошибка Telegram.")
        return payload["result"]
    def fetch(self, file_id):
        info=self.call("getFile",{"file_id":file_id})
        with self.http.stream("GET","https://api.telegram.org/file/bot"+self.token+"/"+info["file_path"]) as resp:
            resp.raise_for_status()
            data=bytearray()
            for chunk in resp.iter_bytes(65536):
                data.extend(chunk)
                if len(data)>MAX_FILE:
                    raise ValueError("Превышен лимит файла.")
        return bytes(data)
    def send(self, uid, item):
        if "text" in item:
            markup=({"inline_keyboard":[[{"text":"Открыть студию","web_app":{"url":item["studio"]}}]]}
                    if "studio" in item else KEYBOARD)
            return self.call("sendMessage",{"chat_id":uid,"text":item["text"],"reply_markup":markup})
        path=Path(item["file"])
        with path.open("rb") as f:
            return self.call("sendDocument",{"chat_id":str(uid),"caption":item.get("caption","")},{"document":(path.name,f)})


def process(db, update, allow, telegram):
    uid=None
    message=update.get("message",{})
    idx=update["update_id"]
    with db:
        db.execute("BEGIN IMMEDIATE")
        if idx<db.execute("SELECT val FROM cursor").fetchone()[0]:
            return
        if message.get("chat",{}).get("type")=="private":
            uid=message["from"]["id"]
        if uid in allow:
            db.execute("SAVEPOINT handle_message")
            try:
                result=dispatch(db,uid,message,telegram.fetch)
            except Exception as e:
                db.execute("ROLLBACK TO handle_message")
                logging.warning("Project operation failed: %s",type(e).__name__)
                msg=(str(e) if isinstance(e,ValueError) and not isinstance(e,(json.JSONDecodeError, UnicodeError))
                     and any("а"<=c.lower()<="я" for c in str(e)) else "Проверьте команду, формат файла или настройки сервиса. Можно повторить действие.")
                result=[{"text":msg[:500]}]
            db.execute("RELEASE handle_message")
            db.executemany("INSERT INTO outbox(uid,payload) VALUES(?,?)",[(uid,J(r)) for r in result])
        db.execute("UPDATE cursor SET val=?",(idx+1,))


def flush(db,tg):
    rows=db.execute("SELECT id,uid,payload,tries FROM outbox WHERE due<=? ORDER BY id LIMIT 25",(time.time(),)).fetchall()
    for rid,uid,value,tries in rows:
        try:
            tg.send(uid,json.loads(value))
        except Exception as e:
            logging.warning("Delivery failed: %s",type(e).__name__)
            with db:
                db.execute("UPDATE outbox SET tries=?,due=? WHERE id=?",(tries+1,time.time()+min(300,3*2**min(tries,7)),rid))
        else:
            with db:
                db.execute("DELETE FROM outbox WHERE id=?",(rid,))


def main():
    token=os.environ.get("TELEGRAM_BOT_TOKEN")
    allow={int(v.strip()) for v in os.getenv("ALLOWED_USER_IDS","").split(",") if v.strip()}
    if not token or not allow:
        raise SystemExit("Укажите TELEGRAM_BOT_TOKEN и ALLOWED_USER_IDS для закрытого пилота.")
    studio.ROOT.mkdir(parents=True,exist_ok=True)
    db=sqlite3.connect(studio.ROOT/"bot.sqlite",timeout=120)
    init(db)
    tg=Telegram(token)
    tg.call("getMe",{})
    if os.getenv("MINIAPP_URL"):
        import threading
        from mini import serve
        threading.Thread(target=serve, daemon=True).start()
    while True:
        try:
            flush(db,tg)
            offset=db.execute("SELECT val FROM cursor").fetchone()[0]
            updates=tg.call("getUpdates",{"offset":offset,"timeout":5,"limit":10,"allowed_updates":["message"]})
            for update in updates:
                process(db,update,allow,tg)
                flush(db,tg)
        except Exception as e:
            logging.warning("Polling paused: %s",type(e).__name__)
            time.sleep(3)


if __name__=="__main__":
    main()
