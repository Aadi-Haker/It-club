import socketserver
import struct
import threading
import time

import pytest

from app.upload_scanner import ClamAVScanner, MalwareDetected, ScannerUnavailable


def scanner_server(verdict=b'stream: OK', version=b'ClamAV 1.5.5/12345/Mon Dec 28 00:00:00 2026', ping_delay=0):
    class Handler(socketserver.StreamRequestHandler):
        def _command(self):
            data=bytearray()
            while not data.endswith(b'\0'):
                part=self.rfile.read(1)
                if not part: return bytes(data)
                data.extend(part)
            return bytes(data)

        def handle(self):
            while True:
                command=self._command()
                if not command: return
                if command==b'zPING\0':
                    if ping_delay: time.sleep(ping_delay)
                    response=b'PONG\0'
                elif command==b'zVERSION\0':
                    response=version+b'\0'
                elif command==b'zINSTREAM\0':
                    while True:
                        size_bytes=self.rfile.read(4)
                        if len(size_bytes)!=4: return
                        size=struct.unpack('!I',size_bytes)[0]
                        if size==0: break
                        if len(self.rfile.read(size))!=size: return
                    response=verdict+b'\0'
                else:
                    response=b'UNKNOWN COMMAND\0'
                try: self.wfile.write(response)
                except OSError: return

    class Server(socketserver.ThreadingTCPServer):
        allow_reuse_address=True
        daemon_threads=True

    server=Server(('127.0.0.1',0),Handler)
    thread=threading.Thread(target=server.serve_forever,daemon=True)
    thread.start()
    return server,thread


def close_server(server,thread):
    server.shutdown()
    server.server_close()
    thread.join(timeout=2)


def test_clamav_protocol_accepts_clean_stream_with_loaded_signatures():
    server,thread=scanner_server()
    try:
        scanner=ClamAVScanner('127.0.0.1',server.server_address[1],timeout_seconds=2)
        assert scanner.scan(b'clean test image bytes',1024) is True
        assert scanner.health() is True
    finally:
        close_server(server,thread)


def test_clamav_protocol_rejects_malware_verdict():
    server,thread=scanner_server(verdict=b'stream: Eicar-Test-Signature FOUND')
    try:
        scanner=ClamAVScanner('127.0.0.1',server.server_address[1],timeout_seconds=2)
        with pytest.raises(MalwareDetected):
            scanner.scan(b'EICAR sample',1024)
    finally:
        close_server(server,thread)


def test_clamav_protocol_fails_closed_without_loaded_signatures():
    server,thread=scanner_server(version=b'ClamAV 1.5.5/0/Mon Dec 28 00:00:00 2026')
    try:
        scanner=ClamAVScanner('127.0.0.1',server.server_address[1],timeout_seconds=2)
        with pytest.raises(ScannerUnavailable):
            scanner.scan(b'image',1024)
    finally:
        close_server(server,thread)


def test_clamav_protocol_fails_closed_on_timeout_and_connection_error():
    server,thread=scanner_server(ping_delay=1.2)
    try:
        scanner=ClamAVScanner('127.0.0.1',server.server_address[1],timeout_seconds=1)
        with pytest.raises(ScannerUnavailable):
            scanner.scan(b'image',1024)
    finally:
        close_server(server,thread)

    scanner=ClamAVScanner('127.0.0.1',1,timeout_seconds=1)
    with pytest.raises(ScannerUnavailable):
        scanner.scan(b'image',1024)


def test_clamav_protocol_rejects_empty_and_oversized_uploads_before_connection():
    scanner=ClamAVScanner('127.0.0.1',1,timeout_seconds=1)
    with pytest.raises(ScannerUnavailable):
        scanner.scan(b'',1024)
    with pytest.raises(ScannerUnavailable):
        scanner.scan(b'oversized',4)