"""Extract the supplied F2 archive into a new directory, retaining its original files."""
import argparse
from pathlib import Path, PurePosixPath
import shutil
import stat
import zipfile


def extract(source, target):
    target.mkdir(parents=True, exist_ok=False)
    with zipfile.ZipFile(source) as archive:
        for item in archive.infolist():
            name = item.filename
            if not item.flag_bits & 0x800:
                try:
                    name = name.encode('cp437').decode('utf-8')
                except UnicodeDecodeError:
                    pass
            parts = PurePosixPath(name).parts
            if not parts or parts[0] == '__MACOSX' or parts[-1] == '.DS_Store':
                continue
            if name.startswith('/') or '..' in parts or stat.S_ISLNK(item.external_attr >> 16):
                raise ValueError(f'Unsafe archive entry: {name!r}')
            dest = target.joinpath(*parts)
            if item.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
            else:
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(item) as src, dest.open('xb') as dst:
                    shutil.copyfileobj(src, dst)
    matches = [p.parent for p in target.glob('*/tools') if (p.parent/'data/route.xlsx').is_file()]
    if len(matches) != 1:
        raise ValueError('Expected one F2 kit with tools/ and data/route.xlsx')
    return matches[0]


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--archive', type=Path, default=Path(__file__).resolve().parent/'data/source/f2-source.zip')
    p.add_argument('--out', type=Path, required=True)
    args = p.parse_args()
    print(extract(args.archive, args.out))
