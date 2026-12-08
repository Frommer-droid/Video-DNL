import pytest

from native_host import HelperError, friendly_error, validate_url


@pytest.mark.parametrize(
    "url",
    [
        "https://www.youtube.com/watch?v=iSWktyygXDQ",
        "http://example.com/video.mp4",
        "https://youtu.be/iSWktyygXDQ?t=10",
    ],
)
def test_valid_urls(url):
    assert validate_url(url) == url


@pytest.mark.parametrize(
    "url",
    [
        "",
        "   ",
        "file:///C:/video.mp4",
        "javascript:alert(1)",
        "ftp://example.com/video.mp4",
        "not-a-url",
        None,
        123,
    ],
)
def test_invalid_urls(url):
    with pytest.raises(HelperError):
        validate_url(url)


def test_too_long_url():
    with pytest.raises(HelperError):
        validate_url("https://example.com/" + "a" * 5000)


def test_friendly_error_strips_prefix():
    assert friendly_error(Exception("ERROR: Something went wrong")) == "Something went wrong"


def test_friendly_error_translates_unavailable():
    message = friendly_error(Exception("ERROR: Video unavailable"))
    assert message == "Видео недоступно."


def test_friendly_error_drm():
    message = friendly_error(Exception("This video is DRM protected"))
    assert "DRM" in message


def test_friendly_error_403():
    message = friendly_error(
        Exception("ERROR: unable to download video data: HTTP Error 403: Forbidden")
    )
    assert "403" in message


def test_retryable_errors():
    from native_host import DownloadJob

    assert DownloadJob.is_retryable_error(Exception("HTTP Error 403: Forbidden"))
    assert DownloadJob.is_retryable_error(Exception("Read timed out"))
    assert DownloadJob.is_retryable_error(Exception("Connection reset by peer"))
    assert not DownloadJob.is_retryable_error(Exception("Unsupported URL"))
    assert not DownloadJob.is_retryable_error(Exception("Private video"))
