import argparse
import json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'dist'
DATASET = ROOT / 'dataset'
MAX_BYTES = 32 * 1024 * 1024


def valid_points(points):
    return isinstance(points, list) and len(points) == 4 and all(
        isinstance(pair, list) and len(pair) == 2 and
        all(type(n) in (float, int) and 0 <= n <= 1 for n in pair)
        for pair in points
    )


def valid_annotation(data):
    return (isinstance(data, dict) and set(data) == {'width', 'height', 'corners', 'detected'}
            and all(type(data[k]) is int and data[k] > 0 for k in ('width', 'height'))
            and valid_points(data['corners'])
            and (data['detected'] is None or valid_points(data['detected'])))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIST, **kwargs)

    def do_POST(self):
        if self.path != '/upload' or not (DIST / 'index.html').is_file():
            return self.send_error(404)
        if 'id="submitGT"' not in (DIST / 'index.html').read_text():
            return self.send_error(404)
        if self.headers.get_content_type() != 'image/jpeg':
            return self.send_error(415)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            data = json.loads(self.headers.get('X-Annotation', ''))
        except (ValueError, RecursionError):
            return self.send_error(400)
        if size > MAX_BYTES:
            return self.send_error(413)
        if size <= 0 or not valid_annotation(data):
            return self.send_error(400)
        image = self.rfile.read(size)
        if len(image) != size or not image.startswith(b'\xff\xd8\xff') or not image.endswith(b'\xff\xd9'):
            return self.send_error(400)
        DATASET.mkdir(mode=0o700, exist_ok=True)
        with TemporaryDirectory(dir=DATASET) as temp:
            folder = Path(temp)
            (folder / 'image.jpg').write_bytes(image)
            (folder / 'ground-truth.json').write_text(json.dumps(data, indent=2) + '\n')
            folder.rename(DATASET / uuid4().hex)
        self.send_response(201)
        self.end_headers()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--bind', default='127.0.0.1')
    host = parser.parse_args().bind
    with ThreadingHTTPServer((host, 8000), Handler) as server:
        print(f'Serving on {host}:8000', flush=True)
        server.serve_forever()
