"""The drone camera, streamed by the Raspberry Pi over UDP. Only the newest frame is kept, so slow inference
never builds up a delay.

UdpSource speaks the udpcam protocol: every second it sends "hello <VIDEO_PORT>" to the Pi's udpcam-send
(UDP 5006), which then streams one JPEG per datagram to that port. udpcam-send serves several receivers at
once, so this runs next to mission control (5005) and udpcam-serve without fighting over a port.
"""

import socket
import threading
import time

import cv2
import numpy as np


class LatestFrame:
    def __init__(self):
        self._lock = threading.Lock()
        self._frame = None
        self._jpeg = None
        self._seq = 0
        self._time = 0.0
        self._times = []
        self.error = None
        self.sender = None

    def put(self, frame, jpeg=None):
        now = time.time()
        with self._lock:
            self._frame, self._jpeg, self._seq, self._time = frame, jpeg, self._seq + 1, now
            self._times = [t for t in self._times if now - t < 2] + [now]

    def get(self):
        with self._lock:
            return self._frame, self._seq

    def jpeg(self):
        """The newest frame as JPEG bytes (as received when possible) and its sequence number."""
        with self._lock:
            frame, jpg, seq = self._frame, self._jpeg, self._seq
        if jpg is None and frame is not None:
            ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
            jpg = buf.tobytes() if ok else None
        return jpg, seq

    def age(self):
        return time.time() - self._time if self._time else None

    def fps(self):
        now = time.time()
        with self._lock:
            return len([t for t in self._times if now - t < 2]) / 2.0

    def start(self):
        threading.Thread(target=self._run, daemon=True, name=type(self).__name__).start()
        return self


class UdpSource(LatestFrame):
    """Receives udpcam JPEG datagrams on video_port and keeps saying hello to the Pi."""

    def __init__(self, pi_host, video_port, hello_port):
        super().__init__()
        self.pi_host, self.video_port, self.hello_port = pi_host, video_port, hello_port
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1 << 21)
        try:
            self.sock.bind(("0.0.0.0", video_port))
        except OSError as e:
            raise SystemExit("[bananaguard] UDP port %d is busy (%s). Set VIDEO_PORT to a free port." % (video_port, e))

    def _run(self):
        hello = b"hello %d" % self.video_port
        self.sock.settimeout(0.5)
        pi_ip, last_hello = None, 0.0
        while True:
            if time.time() - last_hello > 1:
                last_hello = time.time()
                try:
                    pi_ip = pi_ip or socket.gethostbyname(self.pi_host)
                    self.sock.sendto(hello, (pi_ip, self.hello_port))
                except OSError as e:     # name not resolvable yet, network down: keep trying
                    pi_ip = None
                    self.error = "can't reach the Pi at %s (%s)" % (self.pi_host, e)
            try:
                packet, addr = self.sock.recvfrom(65535)
            except OSError:              # timeout or a Wi-Fi blip
                age = self.age()
                if pi_ip and (age is None or age > 3):
                    self.error = "no video from %s (%s): is udpcam-send running?" % (self.pi_host, pi_ip)
                continue
            if packet[:2] != b"\xff\xd8":   # not a JPEG
                continue
            frame = cv2.imdecode(np.frombuffer(packet, np.uint8), cv2.IMREAD_COLOR)
            if frame is None:
                continue
            self.sender, self.error = addr[0], None
            self.put(frame, packet)
