from io import BytesIO
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError


MAX_IMAGE_DIMENSION = 8192
MAX_IMAGE_PIXELS = 16_000_000
MAX_GALLERY_UPLOAD_BYTES = 5 * 1024 * 1024
MAX_STORED_IMAGE_BYTES = 5 * 1024 * 1024
ALLOWED_IMAGE_FORMATS = {'JPEG', 'PNG', 'WEBP'}


class GalleryImageError(ValueError):
    pass


def _webp_bytes(image, quality, method=4):
    output = BytesIO()
    image.save(output, format='WEBP', quality=quality, method=method, exif=b'')
    return output.getvalue()


def _optimized_original(image):
    current = image.copy()
    for _ in range(7):
        for quality in (82, 68, 54):
            data = _webp_bytes(current, quality)
            if len(data) <= MAX_STORED_IMAGE_BYTES:
                return data
        width, height = current.size
        if width <= 256 and height <= 256:
            break
        current = current.resize((max(1, int(width * 0.8)), max(1, int(height * 0.8))), Image.Resampling.LANCZOS)
    raise GalleryImageError('The optimized image exceeds the 5 MB storage limit.')


def process_gallery_image(data):
    if not isinstance(data, bytes) or not data or len(data) > MAX_GALLERY_UPLOAD_BYTES:
        raise GalleryImageError('Each image must be smaller than 5 MB.')
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(BytesIO(data)) as source:
                if source.format not in ALLOWED_IMAGE_FORMATS:
                    raise GalleryImageError('Only real JPEG, PNG, and WebP images are supported.')
                width, height = source.size
                if not 0 < width <= MAX_IMAGE_DIMENSION or not 0 < height <= MAX_IMAGE_DIMENSION or width * height > MAX_IMAGE_PIXELS:
                    raise GalleryImageError('Image dimensions must be at most 8192 × 8192 and 16 megapixels.')
                source.verify()
            with Image.open(BytesIO(data)) as source:
                image = ImageOps.exif_transpose(source)
                image.load()
                width, height = image.size
                if not 0 < width <= MAX_IMAGE_DIMENSION or not 0 < height <= MAX_IMAGE_DIMENSION or width * height > MAX_IMAGE_PIXELS:
                    raise GalleryImageError('Image dimensions must be at most 8192 × 8192 and 16 megapixels.')
                has_alpha = 'A' in image.getbands() or 'transparency' in image.info
                image = image.convert('RGBA' if has_alpha else 'RGB')
                original = _optimized_original(image)
                thumbnail = image.copy()
                thumbnail.thumbnail((960, 960), Image.Resampling.LANCZOS)
                return original, _webp_bytes(thumbnail, 80, method=4), width, height
    except GalleryImageError:
        raise
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning) as error:
        raise GalleryImageError('Upload a complete, decodable JPEG, PNG, or WebP image.') from error