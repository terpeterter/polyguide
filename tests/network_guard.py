"""Блокирует внешние соединения, оставляя локальные сокеты для TestClient."""

from contextlib import contextmanager
import ipaddress
import socket


def _is_loopback(family, address):
    unix_family = getattr(socket, "AF_UNIX", None)
    if unix_family is not None and family == unix_family:
        return True

    host = address[0] if isinstance(address, tuple) and address else address
    if isinstance(host, bytes):
        host = host.decode("ascii", errors="ignore")
    if not isinstance(host, str):
        return False
    if host.lower() == "localhost":
        return True

    try:
        return ipaddress.ip_address(host.strip("[]").split("%", 1)[0]).is_loopback
    except ValueError:
        return False


@contextmanager
def deny_external_network(error_type=AssertionError):
    """Запрещает сеть наружу, но разрешает AF_UNIX и loopback."""
    original_connect = socket.socket.connect
    original_create_connection = socket.create_connection

    def guarded_connect(sock, address):
        if _is_loopback(sock.family, address):
            return original_connect(sock, address)
        raise error_type("Внешняя сеть отключена в тестах")

    def guarded_create_connection(address, *args, **kwargs):
        family = kwargs.get("family", socket.AF_UNSPEC)
        if _is_loopback(family, address):
            return original_create_connection(address, *args, **kwargs)
        raise error_type("Внешняя сеть отключена в тестах")

    socket.socket.connect = guarded_connect
    socket.create_connection = guarded_create_connection
    try:
        yield
    finally:
        socket.socket.connect = original_connect
        socket.create_connection = original_create_connection
