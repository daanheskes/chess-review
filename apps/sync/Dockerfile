FROM python:3.13-alpine
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py validation.py ./
USER 65534:65534
EXPOSE 8765
CMD ["python", "-u", "server.py"]
