import re
import socket
import struct
import time


class ScannerUnavailable(Exception):
    pass


class MalwareDetected(Exception):
    pass


class ClamAVScanner:
    def __init__(self, host='clamav', port=3310, timeout_seconds=10, chunk_size=65536):
        if not host or not 1 <= int(port) <= 65535 or not 1 <= int(timeout_seconds) <= 120:
            raise ValueError('Invalid ClamAV connection settings.')
        self.host = host
        self.port = int(port)
        self.timeout_seconds = int(timeout_seconds)
        self.chunk_size = max(4096, min(int(chunk_size), 1024 * 1024))

    @staticmethod
    def _reply(connection, deadline):
        response = bytearray()
        while len(response) <= 4096:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise ScannerUnavailable('ClamAV response timed out.')
            connection.settimeout(remaining)
            chunk = connection.recv(1024)
            if not chunk:
                raise ScannerUnavailable('ClamAV closed the connection.')
            terminator = chunk.find(b'\0')
            response.extend(chunk if terminator < 0 else chunk[:terminator])
            if terminator >= 0:
                return bytes(response)
        raise ScannerUnavailable('ClamAV response was too large.')

    def _verify_daemon(self, connection, deadline):
        connection.settimeout(max(0.001, deadline - time.monotonic()))
        connection.sendall(b'zPING\0')
        if self._reply(connection, deadline) != b'PONG':
            raise ScannerUnavailable('ClamAV health check failed.')
        connection.settimeout(max(0.001, deadline - time.monotonic()))
        connection.sendall(b'zVERSION\0')
        version = self._reply(connection, deadline)
        if not re.search(rb'/([1-9][0-9]*)/', version):
            raise ScannerUnavailable('ClamAV signatures are unavailable.')

    def health(self):
        deadline = time.monotonic() + self.timeout_seconds
        try:
            with socket.create_connection((self.host, self.port), timeout=self.timeout_seconds) as connection:
                self._verify_daemon(connection, deadline)
        except ScannerUnavailable:
            raise
        except (OSError, TimeoutError, ValueError) as error:
            raise ScannerUnavailable('ClamAV is unavailable.') from error
        return True

    def scan(self, data, max_bytes):
        if not isinstance(data, bytes) or not data or len(data) > max_bytes:
            raise ScannerUnavailable('Upload size is outside the scanner limit.')
        deadline = time.monotonic() + self.timeout_seconds
        try:
            with socket.create_connection((self.host, self.port), timeout=self.timeout_seconds) as connection:
                self._verify_daemon(connection, deadline)
                connection.settimeout(max(0.001, deadline - time.monotonic()))
                connection.sendall(b'zINSTREAM\0')
                for offset in range(0, len(data), self.chunk_size):
                    chunk = data[offset:offset + self.chunk_size]
                    connection.settimeout(max(0.001, deadline - time.monotonic()))
                    connection.sendall(struct.pack('!I', len(chunk)) + chunk)
                connection.settimeout(max(0.001, deadline - time.monotonic()))
                connection.sendall(struct.pack('!I', 0))
                verdict = self._reply(connection, deadline)
        except ScannerUnavailable:
            raise
        except (OSError, TimeoutError, ValueError) as error:
            raise ScannerUnavailable('ClamAV is unavailable.') from error
        if verdict == b'stream: OK':
            return True
        if verdict.endswith(b' FOUND'):
            raise MalwareDetected('The upload was rejected by malware scanning.')
        raise ScannerUnavailable('ClamAV returned an invalid scan response.')