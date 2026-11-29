FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DATA_DIR=/data HOME=/home/studio
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-impress fonts-liberation fonts-dejavu-core ffmpeg poppler-utils && rm -rf /var/lib/apt/lists/* && useradd --create-home studio && mkdir /data && chown studio:studio /data
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY visual.py studio.py bot.py files.py metrics.py mini.py studio.html ./
USER studio
CMD ["python","bot.py"]
