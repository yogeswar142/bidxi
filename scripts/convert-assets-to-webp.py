import os
import glob
from PIL import Image

ASSETS_DIR = os.path.join("packages", "client", "public", "assets")

def convert_assets():
    png_files = glob.glob(os.path.join(ASSETS_DIR, "*", "*.png"))
    print(f"Found {len(png_files)} PNG files to convert...")

    total_png_bytes = 0
    total_webp_bytes = 0

    for png_path in png_files:
        png_size = os.path.getsize(png_path)
        total_png_bytes += png_size

        subfolder = os.path.basename(os.path.dirname(png_path))
        filename = os.path.basename(png_path)
        base_name, _ = os.path.splitext(filename)
        webp_path = os.path.join(os.path.dirname(png_path), f"{base_name}.webp")

        with Image.open(png_path) as im:
            orig_w, orig_h = im.size

            # Target resolutions
            if subfolder == "backgrounds":
                max_w = 1920
                if orig_w > max_w:
                    new_h = int(orig_h * (max_w / orig_w))
                    im = im.resize((max_w, new_h), Image.Resampling.LANCZOS)
                quality = 82
            elif subfolder == "players":
                max_w = 800
                if orig_w > max_w:
                    new_h = int(orig_h * (max_w / orig_w))
                    im = im.resize((max_w, new_h), Image.Resampling.LANCZOS)
                quality = 85
            elif subfolder == "ui":
                if "pedestal" in base_name:
                    max_w = 1200
                    if orig_w > max_w:
                        new_h = int(orig_h * (max_w / orig_w))
                        im = im.resize((max_w, new_h), Image.Resampling.LANCZOS)
                elif "gavel" in base_name:
                    max_w = 512
                    if orig_w > max_w:
                        new_h = int(orig_h * (max_w / orig_w))
                        im = im.resize((max_w, new_h), Image.Resampling.LANCZOS)
                elif "marquee" in base_name:
                    max_w = 800
                    if orig_w > max_w:
                        new_h = int(orig_h * (max_w / orig_w))
                        im = im.resize((max_w, new_h), Image.Resampling.LANCZOS)
                quality = 85
            else:
                quality = 85

            # Save as WebP
            im.save(webp_path, "WEBP", quality=quality, method=6)

        webp_size = os.path.getsize(webp_path)
        total_webp_bytes += webp_size
        reduction = (1 - webp_size / png_size) * 100
        print(f"[OK] {subfolder}/{filename}: {png_size // 1024} KB -> {webp_size // 1024} KB (-{reduction:.1f}%)")

        # Delete the large PNG now that WebP is created
        os.remove(png_path)

    total_mb_before = total_png_bytes / (1024 * 1024)
    total_mb_after = total_webp_bytes / (1024 * 1024)
    total_reduction = (1 - total_webp_bytes / total_png_bytes) * 100
    print("\n-----------------------------------------------------")
    print(f"Total Before: {total_mb_before:.2f} MB")
    print(f"Total After:  {total_mb_after:.2f} MB")
    print(f"Overall Size Reduction: -{total_reduction:.1f}%")
    print("-----------------------------------------------------")

if __name__ == "__main__":
    convert_assets()
