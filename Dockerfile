FROM python:3.11-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY assets ./assets
COPY src ./src
COPY scripts ./scripts

RUN mkdir -p /app/jobs_data && chmod 777 /app/jobs_data

ENV PYTHONPATH=/app/src
ENV JOBS_DIR=/app/jobs_data
ENV PORT=7860

EXPOSE 7860

CMD ["sh", "-c", "uvicorn app:app --host 0.0.0.0 --port ${PORT:-7860}"]
