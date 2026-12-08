from native_host import (
    build_format_selector,
    build_playlist_probe,
    build_video_probe,
    collect_audio,
    collect_output_files,
    collect_video_qualities,
)

FORMATS = [
    {
        "format_id": "137",
        "height": 1080,
        "vcodec": "avc1.640028",
        "acodec": "none",
        "ext": "mp4",
        "tbr": 4000,
        "filesize": 100,
    },
    {
        "format_id": "248",
        "height": 1080,
        "vcodec": "vp9",
        "acodec": "none",
        "ext": "webm",
        "tbr": 3000,
        "filesize": 90,
    },
    {
        "format_id": "18",
        "height": 360,
        "vcodec": "avc1",
        "acodec": "mp4a",
        "ext": "mp4",
        "tbr": 500,
        "filesize": 10,
    },
    {
        "format_id": "140",
        "vcodec": "none",
        "acodec": "mp4a",
        "ext": "m4a",
        "abr": 128,
        "filesize": 5,
    },
]


def test_quality_grouping_keeps_best_per_height():
    qualities = collect_video_qualities(FORMATS)
    assert [item["height"] for item in qualities] == [1080, 360]
    assert qualities[0]["formatId"] == "137"
    assert qualities[0]["muxed"] is False
    assert qualities[1]["muxed"] is True


def test_audio_grouping():
    audio = collect_audio(FORMATS)
    assert audio[0]["ext"] == "m4a"
    assert audio[0]["abr"] == 128


def test_format_selector_for_height():
    selector = build_format_selector("1080", None)
    assert "height<=1080" in selector
    assert "height=1080" in selector
    assert "bestaudio" in selector
    assert selector.endswith("/best")


def test_format_selector_prefers_exact_height_before_fallback():
    selector = build_format_selector("2160", None)
    assert selector.index("height=2160") < selector.index("height<=2160")
    assert "bestaudio[ext=m4a]" in selector


def test_format_selector_for_best():
    selector = build_format_selector("best", None)
    assert "bestvideo" in selector
    assert "height<=" not in selector
    assert "height=" not in selector
    assert "bestaudio[ext=m4a]" in selector


def test_format_selector_with_explicit_format():
    assert build_format_selector("1080", "137") == "137+bestaudio/best"


def test_format_selector_ignores_unsafe_format_id():
    selector = build_format_selector("1080", "137; rm -rf /")
    assert "rm -rf" not in selector


def test_video_probe_shape():
    info = {
        "id": "abc",
        "title": "Test",
        "uploader": "Author",
        "duration": 30,
        "formats": FORMATS,
        "thumbnail": "https://example.com/thumb.jpg",
        "extractor_key": "Youtube",
        "webpage_url": "https://www.youtube.com/watch?v=abc",
    }
    probe = build_video_probe(info)
    assert probe["kind"] == "video"
    assert probe["title"] == "Test"
    assert probe["defaultQuality"] == "1080"
    assert len(probe["qualities"]) == 2


def test_playlist_probe_shape():
    info = {
        "id": "list",
        "title": "Playlist",
        "_type": "playlist",
        "playlist_count": 2,
        "entries": [
            {"id": "a", "title": "First", "url": "https://youtu.be/a"},
            {"id": "b", "title": "Second", "url": "https://youtu.be/b"},
        ],
    }
    probe = build_playlist_probe(info)
    assert probe["kind"] == "playlist"
    assert probe["playlist"]["count"] == 2
    assert [entry["id"] for entry in probe["playlist"]["entries"]] == ["a", "b"]


def test_collect_output_files(tmp_path):
    output = tmp_path / "video.mp4"
    output.write_bytes(b"data")
    info = {"requested_downloads": [{"filepath": str(output)}]}
    assert collect_output_files(info) == [str(output)]
