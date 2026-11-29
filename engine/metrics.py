"""Aggregate feedback for a rolling design review; private text and uploads never enter this report."""
import sqlite3
from datetime import date, timedelta
from pathlib import Path
import os
import json

def summarize(db, since):
    return {k:v for k,v in db.execute(
        "SELECT kind,COUNT(*) FROM signals WHERE date>=? GROUP BY kind ORDER BY kind",(since,))}

if __name__=="__main__":
    db=sqlite3.connect((Path(os.getenv("DATA_DIR","data")).resolve()/"bot.sqlite").as_uri()+"?mode=ro",uri=True)
    start=(date.today()-timedelta(days=6)).isoformat()
    print(json.dumps({"since":start,"events":summarize(db,start)},ensure_ascii=False,indent=2))
