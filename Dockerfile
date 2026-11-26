FROM python:3.12-slim
WORKDIR /app
COPY server.py diagnostics.py /app/
COPY web/ /app/web/
COPY data/center.sqlite3 /app/data/center.sqlite3
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8000 HOST=0.0.0.0
USER 65532:65532
EXPOSE 8000
CMD ["python", "server.py"]
