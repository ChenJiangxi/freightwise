FROM python:3.12-slim
WORKDIR /app
COPY server.py diagnostics.py /app/
COPY web/ /app/web/
COPY data/center.sqlite3 data/simulations.json data/flow-analysis.json data/optimization-bounds.json data/optimization-bound-certificates.json.gz data/lane-windows.json data/heuristics.json /app/data/
COPY data/replay/ /app/data/replay/
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8000 HOST=0.0.0.0
USER 65532:65532
EXPOSE 8000
CMD ["python", "server.py"]
