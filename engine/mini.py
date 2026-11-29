"""Optional HTTPS Mini App (behind a reverse proxy). Read/render from the same version store."""
import hashlib
import hmac
import json
import os
import sqlite3
import subprocess
import tempfile
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit
import bot
import studio


def identity(raw, token, now):
    pairs=parse_qsl(raw, keep_blank_values=True, max_num_fields=40)
    values=dict(pairs)
    if len(values)!=len(pairs):
        raise ValueError("Некорректные данные.")
    supplied=values.pop("hash","")
    data="\n".join(k+"="+values[k] for k in sorted(values))
    secret=hmac.new(b"WebAppData",token.encode(),hashlib.sha256).digest()
    expected=hmac.new(secret,data.encode(),hashlib.sha256).hexdigest()
    if not hmac.compare_digest(supplied,expected) or not 0<=now-int(values.get("auth_date","0"))<=3600:
        raise ValueError("Откройте студию заново из Telegram.")
    return int(json.loads(values["user"])["id"])


def head(db,uid):
    row=db.execute("SELECT project FROM users WHERE uid=?",(uid,)).fetchone()
    if not row:
        raise ValueError("Создайте проект в боте.")
    s=json.loads(row[0])
    row=db.execute("SELECT doc FROM versions WHERE uid=? AND project=? AND rev=?",(uid,s["id"],s["revision"])).fetchone()
    if not row:
        raise ValueError("Сначала соберите презентацию в чате.")
    return {"project":s["id"],"revision":s["revision"],"deck":json.loads(row[0])}


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass
    def respond(self,status,body,typ):
        self.send_response(status)
        self.send_header("Content-Type",typ)
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def reply(self,code,obj):
        self.respond(code,json.dumps(obj,ensure_ascii=False).encode(),"application/json; charset=utf-8")
    def do_GET(self):
        if urlsplit(self.path).path!="/":
            return self.reply(404,{"error":"Страница не найдена."})
        self.respond(200,Path(__file__).with_name("studio.html").read_bytes(),"text/html; charset=utf-8")
    def do_POST(self):
        try:
            uid=identity(self.headers.get("X-Telegram-Init-Data",""),os.environ["TELEGRAM_BOT_TOKEN"],time.time())
            if uid not in {int(x) for x in os.environ["ALLOWED_USER_IDS"].split(",") if x.strip()}:
                raise ValueError()
        except (ValueError,TypeError,KeyError):
            return self.reply(403,{"error":"Откройте студию кнопкой в чате бота."})
        db=sqlite3.connect(studio.ROOT/"bot.sqlite",timeout=30)
        try:
            length=int(self.headers.get("Content-Length","0"))
            if not 0<=length<=12000:
                return self.reply(413,{"error":"Слишком большой запрос."})
            body=json.loads(self.rfile.read(length) or b"{}")
            if not isinstance(body,dict):
                raise ValueError()
            if self.path=="/api/state":
                return self.reply(200,head(db,uid))
            if self.path not in ("/api/edit","/api/preview"):
                return self.reply(404,{"error":"Страница не найдена."})
            if self.path=="/api/edit":
                db.execute("BEGIN IMMEDIATE")
            state=head(db,uid)
            if state["project"]!=body.get("project") or state["revision"]!=body.get("revision"):
                return self.reply(409,{"error":"Проект изменился. Обновите студию."})
            if self.path=="/api/edit":
                command=body["command"]
                if not isinstance(command,str) or command.split(" ",1)[0] not in {"/edit","/cell","/chart","/undo"}:
                    raise ValueError()
                result=bot.dispatch(db,uid,{"text":command},None)
                db.executemany("INSERT INTO outbox(uid,payload) VALUES(?,?)",[(uid,bot.J(r)) for r in result])
                db.commit()
                return self.reply(200,head(db,uid))
            page=body.get("page")
            if type(page) is not int or not 1<=page<=len(state["deck"]["slides"]):
                raise ValueError()
            root=studio.ROOT/str(uid)/state["project"]/str(state["revision"])
            cached=root/("page-%d.png"%page)
            if not cached.exists():
                with tempfile.TemporaryDirectory(dir=root) as temp:
                    dest=Path(temp)/"p"
                    subprocess.run(["pdftoppm","-f",str(page),"-l",str(page),"-scale-to","1024","-png","-singlefile",str(root/"presentation.pdf"),str(dest)],check=True,timeout=25,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                    dest.with_suffix(".png").replace(cached)
            self.respond(200,cached.read_bytes(),"image/png")
        except (ValueError,KeyError,TypeError,IndexError):
            self.reply(400,{"error":"Проверьте текст, размер поля и выбранный объект."})
        except Exception:
            self.reply(503,{"error":"Не удалось завершить операцию. Проверьте актуальную версию."})
        finally:
            db.close()


def serve():
    ThreadingHTTPServer(("0.0.0.0",int(os.getenv("MINIAPP_PORT","8080"))),Handler).serve_forever()
