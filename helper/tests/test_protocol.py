import struct

import pytest

from native_host import decode_json_payload, encode_message


def test_roundtrip_preserves_unicode():
    message = {
        "type": "probe_result",
        "data": {"title": "Привет, мир", "uploader": "Автор"},
    }
    encoded = encode_message(message)
    length = struct.unpack("<I", encoded[:4])[0]
    assert length == len(encoded) - 4
    assert decode_json_payload(encoded[4:]) == message


def test_decode_empty_object():
    assert decode_json_payload(b"{}") == {}


def test_decode_invalid_json_raises():
    with pytest.raises(Exception):
        decode_json_payload(b"not json")
