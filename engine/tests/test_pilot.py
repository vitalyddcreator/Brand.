import copy
import hashlib
import hmac
import io
import json
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlencode
import httpx
from PIL import Image
from pptx import Presentation
from pypdf import PdfReader

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import studio, bot, mini
from files import read_document
from metrics import summarize


def fixture(label="Ночная музейная программа"):
    return {"theme":"plum","slides":[{"layout":"cover","title":label,"blocks":["Предложение для партнёров"]},
        {"layout":"columns","title":"Формат участия","blocks":["Мастерская","Круглый стол"]},
        {"layout":"table","title":"Программа","blocks":[],"rows":[["Событие","Формат"],["Открытие","Встреча"]]}]}


class T(unittest.TestCase):
    def setUp(self):
        self.proxies=patch.dict(os.environ,{k:"" for k in ("ALL_PROXY","HTTPS_PROXY","HTTP_PROXY","all_proxy","https_proxy","http_proxy")})
        self.proxies.start()
        self.temp=tempfile.TemporaryDirectory()
        self.root=patch.object(studio,"ROOT",Path(self.temp.name))
        self.root.start()
        self.db=sqlite3.connect(Path(self.temp.name)/"bot.sqlite")
        bot.init(self.db)
    def tearDown(self):
        self.db.close()
        self.root.stop()
        self.proxies.stop()
        self.temp.cleanup()
    def command(self,line):
        with self.db:
            return bot.dispatch(self.db,123,{"text":line},None)

    def test_formats_and_shapes(self):
        for heading in ("Музейная программа","Как работают спектрометры","Отчёт о маршрутах доставки"):
            doc=studio.normalize(fixture(heading))
            ppt,pdf=studio.export(doc,123,Path(self.temp.name)/doc["slides"][0]["id"])
            p=Presentation(ppt)
            self.assertEqual(len(p.slides),3)
            self.assertTrue(any(sh.has_table for sh in p.slides[2].shapes))
            self.assertIn(heading,read_document("test.pptx",ppt.read_bytes()))
            self.assertIn("Формат участия",PdfReader(str(pdf)).pages[1].extract_text())
    def test_edit_undo_isolation_and_restore(self):
        self.command("/outline Обучение | Удержание внимания\nАргументы | Карты | Фотографии\nВывод | Обсуждение")
        base=mini.head(self.db,123)
        self.command("/edit 2 title Два метода")
        new=mini.head(self.db,123)
        for n in [0,2]:
            self.assertEqual(base["deck"]["slides"][n],new["deck"]["slides"][n])
        self.assertEqual(new["deck"]["slides"][1]["title"],"Два метода")
        self.command("/undo")
        self.assertEqual(mini.head(self.db,123)["deck"],base["deck"])
        self.command("/new")
        self.command("/open "+base["project"])
        self.assertEqual(mini.head(self.db,123)["deck"],base["deck"])
        with self.assertRaises(ValueError): mini.head(self.db,999)
        self.command("/remember Без заголовков из трёх строк")
        self.command("/approve")
        self.assertEqual(summarize(self.db,"2000-01-01")["approved"],1)
        self.command("/delete")
        self.assertFalse((studio.ROOT/"123").exists())
        self.assertEqual(summarize(self.db,"2000-01-01"),{})
    def test_photo_logo_and_cells(self):
        img=io.BytesIO()
        Image.new("RGB",(150,80),"teal").save(img,format="PNG")
        imgblob=img.getvalue()
        self.command("/logo")
        with self.db:
            bot.dispatch(self.db,123,{"document":{"file_id":"x","file_name":"logo.png"}},lambda fid: imgblob)
        self.command("/outline Курсы | Модули\nЗанятие | Часть")
        self.command("/photo 2")
        with self.db:
            bot.dispatch(self.db,123,{"photo":[{"file_id":"x"}]},lambda fid:imgblob)
        current=mini.head(self.db,123)
        s=current["deck"]["slides"][1]
        self.assertEqual(s["layout"],"photo")
        out=Path(self.command("/export")[-1]["file"])
        self.assertTrue(any(sh.name==s["id"]+".photo" for sh in Presentation(out).slides[1].shapes))
        self.assertTrue(all(any(sh.name=="brand.logo" for sh in sl.shapes) for sl in Presentation(out).slides))
    def test_telegram_replay(self):
        update={"update_id":7,"message":{"chat":{"type":"private"},"from":{"id":123},"text":"Металлургия"}}
        class Fake: fetch=None
        bot.process(self.db,update,{123},Fake())
        bot.process(self.db,update,{123},Fake())
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM outbox").fetchone()[0],1)
        self.assertEqual(len(json.loads(self.db.execute("SELECT project FROM users").fetchone()[0])["inputs"]),1)
    def test_provider_contract(self):
        queue=[{"questions":["Какой опыт у слушателей?"]},fixture(),{"cmd":"title","slide":2,"value":"Партнёрство"}]
        class AI(BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_POST(self):
                assert self.path=="/v1/chat/completions"
                req=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                assert req["model"]=="test" and len(req["messages"])==2
                body=json.dumps({"choices":[{"message":{"content":json.dumps(queue.pop(0),ensure_ascii=False)}}]}).encode()
                self.send_response(200);self.end_headers();self.wfile.write(body)
        srv=ThreadingHTTPServer(("127.0.0.1",0),AI)
        th=threading.Thread(target=srv.serve_forever,daemon=True);th.start()
        try:
            with patch.dict(os.environ,{"LLM_BASE_URL":f"http://127.0.0.1:{srv.server_port}/v1","LLM_MODEL":"test"}):
                self.command("Музей готовит круглые столы")
                self.assertIn("слушателей",self.command("/brief")[0]["text"])
                self.command("/go")
                self.command("/cell 3 2 2 Дискуссия")
                self.assertEqual(mini.head(self.db,123)["deck"]["slides"][2]["rows"][1][1],"Дискуссия")
                self.command("/change переименуй второй слайд")
                self.command("/apply")
                self.assertEqual(mini.head(self.db,123)["deck"]["slides"][1]["title"],"Партнёрство")
        finally:
            srv.shutdown();srv.server_close();th.join()
    def test_web_app_auth_and_http(self):
        token="local-synthetic"
        import time
        now=int(time.time())
        data={"auth_date":str(now),"user":json.dumps({"id":123})}
        secret=hmac.new(b"WebAppData",token.encode(),hashlib.sha256).digest()
        data["hash"]=hmac.new(secret,("\n".join(k+"="+data[k] for k in sorted(data))).encode(),hashlib.sha256).hexdigest()
        init=urlencode(data)
        self.assertEqual(mini.identity(init,token,now),123)
        with self.assertRaises(ValueError):mini.identity(init,token,now+4000)
        self.command("/outline Издание | Задача\nРезультат | Опубликовать")
        srv=ThreadingHTTPServer(("127.0.0.1",0),mini.Handler)
        th=threading.Thread(target=srv.serve_forever,daemon=True);th.start()
        try:
            with patch.dict(os.environ,{"TELEGRAM_BOT_TOKEN":token,"ALLOWED_USER_IDS":"123"}),httpx.Client(base_url=f"http://127.0.0.1:{srv.server_port}",timeout=35) as client:
                self.assertEqual(client.post("/api/state",json={}).status_code,403)
                client.headers["X-Telegram-Init-Data"]=init
                state=client.post("/api/state",json={}).json()
                v={"project":state["project"],"revision":state["revision"]}
                self.assertEqual(client.post("/api/preview",json=dict(v,page=1)).content[:4],b"\x89PNG")
                self.assertEqual(client.post("/api/edit",json=dict(v,command="/edit 1 title Новый текст")).status_code,200)
                self.assertEqual(client.post("/api/edit",json=dict(v,command="/undo")).status_code,409)
        finally:
            srv.shutdown();srv.server_close();th.join()
    def test_chart_keeps_editable_values(self):
        raw=fixture()
        raw["slides"][1]={"layout":"chart","title":"Участники","series":[["Зал",31],["Онлайн",48]]}
        doc=studio.normalize(raw)
        ppt,pdf=studio.export(doc,123,self.temp.name)
        chart=next(sh.chart for sh in Presentation(ppt).slides[1].shapes if sh.has_chart)
        self.assertEqual(tuple(chart.series[0].values),(31,48))
        self.assertEqual(chart.value_axis.minimum_scale,0)
        self.assertIn("Онлайн",PdfReader(str(pdf)).pages[1].extract_text())

    def test_numeric_guard(self):
        r=fixture()
        r["slides"][0]["title"]="Продажи выросли на 95 процентов"
        with patch.object(studio,"model",return_value=r),self.assertRaises(ValueError):
            studio.author({"inputs":[{"text":"Есть рост продаж"}]},[])
    def test_files(self):
        from docx import Document
        from openpyxl import Workbook
        d=Document();d.add_paragraph("Материал для школы")
        b=io.BytesIO();d.save(b)
        self.assertIn("для школы",read_document("brief.docx",b.getvalue()))
        w=Workbook();w.active.append(["Показатель",24])
        b=io.BytesIO();w.save(b)
        self.assertIn("24",read_document("data.xlsx",b.getvalue()))
        with self.assertRaises(ValueError):read_document("x.bin",b"no")
