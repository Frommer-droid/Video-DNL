import native_host
from native_host import DownloadJob


class FakeYDL:
    calls = 0
    fail_first = False
    always_fail = False
    output_path = ""

    def __init__(self, options):
        self.options = options

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, traceback):
        return False

    def extract_info(self, url, download=True):
        FakeYDL.calls += 1
        if FakeYDL.always_fail or (FakeYDL.fail_first and FakeYDL.calls == 1):
            raise Exception("HTTP Error 403: Forbidden")
        return {
            "id": "fake",
            "title": "Fake",
            "requested_downloads": [{"filepath": FakeYDL.output_path}],
        }

    def sanitize_info(self, info):
        return info


class FakeModule:
    class version:
        __version__ = "test"

    YoutubeDL = FakeYDL


def make_job(tmp_path):
    return DownloadJob(
        {
            "id": "retry-test",
            "url": "https://example.com/video",
            "outputDir": str(tmp_path),
            "mode": "video",
            "quality": "1080",
        }
    )


def configure(monkeypatch, messages):
    FakeYDL.calls = 0
    FakeYDL.fail_first = False
    FakeYDL.always_fail = False
    monkeypatch.setattr(native_host, "yt_module", lambda: FakeModule)
    monkeypatch.setattr(native_host, "write_message", lambda message: messages.append(message))
    monkeypatch.setattr(native_host.time, "sleep", lambda _: None)


def test_retry_re_extracts_and_succeeds(tmp_path, monkeypatch):
    output = tmp_path / "video.mp4"
    output.write_bytes(b"data")
    FakeYDL.output_path = str(output)
    messages = []
    configure(monkeypatch, messages)
    FakeYDL.fail_first = True

    make_job(tmp_path).run()

    assert FakeYDL.calls == 2
    assert messages[0]["type"] == "progress"
    assert messages[0]["stage"] == "retrying"
    assert messages[-1]["type"] == "done"
    assert messages[-1]["files"] == [str(output)]


def test_error_keeps_partial_for_resume(tmp_path, monkeypatch):
    partial = tmp_path / "video.f137.mp4.part"
    partial.write_bytes(b"partial")
    messages = []
    configure(monkeypatch, messages)
    FakeYDL.always_fail = True

    make_job(tmp_path).run()

    assert FakeYDL.calls == 3
    assert messages[-1]["type"] == "error"
    assert "Частично" in messages[-1]["message"]
    assert partial.exists()
