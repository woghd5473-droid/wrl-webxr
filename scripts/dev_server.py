"""
WRL WebXR 프로젝트용 경량 개발 서버
- Python 표준 라이브러리만 사용 (ThreadingHTTPServer + gzip 자동 압축)
- 큰 텍스트 파일(.obj, .urdf, .html, .js, .css)을 gzip 압축 전송하여
  Quest 2 및 HTTPS 터널 환경에서의 로딩 속도를 대폭 개선함
"""
import gzip
import os
import socket
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

COMPRESS_EXTS = {'.obj', '.urdf', '.xml', '.html', '.js', '.css', '.json'}
ROOT_DIR = sys.argv[1] if len(sys.argv) > 1 else os.getcwd()
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8000


class DualStackServer(ThreadingHTTPServer):
    address_family = socket.AF_INET6

    def server_bind(self):
        # Windows에서 IPv6(::1)와 IPv4(127.0.0.1) localhost 요청을 모두 수락
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


class GzipHTTPRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def end_headers(self):
        # 개발 중 최신 수정 파일이 Quest 2에 바로 반영되도록 캐시 제어
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def do_GET(self):
        accept_enc = self.headers.get('Accept-Encoding', '')
        path = self.translate_path(self.path)
        if (
            'gzip' in accept_enc
            and os.path.isfile(path)
            and os.path.splitext(path)[1].lower() in COMPRESS_EXTS
        ):
            try:
                with open(path, 'rb') as f:
                    raw = f.read()
                compressed = gzip.compress(raw, compresslevel=6)
                ctype = self.guess_type(path)
                self.send_response(200)
                self.send_header('Content-Type', ctype)
                self.send_header('Content-Encoding', 'gzip')
                self.send_header('Content-Length', str(len(compressed)))
                self.end_headers()
                self.wfile.write(compressed)
                return
            except Exception:
                pass
        super().do_GET()


if __name__ == '__main__':
    server = DualStackServer(('::', PORT), GzipHTTPRequestHandler)
    print(f'[WRL Dev Server] Serving {ROOT_DIR} on http://localhost:{PORT} (gzip + dual-stack enabled)', flush=True)
    server.serve_forever()
