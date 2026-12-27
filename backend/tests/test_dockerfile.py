from pathlib import Path


def test_api_image_site_copy_sources_exist():
    repository_root = Path(__file__).resolve().parents[2]
    dockerfile = repository_root / "backend" / "Dockerfile"
    copy_lines = [
        line.split()
        for line in dockerfile.read_text(encoding="utf-8").splitlines()
        if line.startswith("COPY --chown=app:app") and line.endswith("/app/site/")
    ]
    sources = [source for parts in copy_lines for source in parts[2:-1]]
    missing_sources = [source for source in sources if not (repository_root / source).exists()]

    assert sources
    assert not missing_sources, f"API image references missing site files: {missing_sources}"