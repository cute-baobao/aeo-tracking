"""Build a portable Compose bundle. Private snapshots are opt-in and stay local."""
from contextlib import closing
from datetime import datetime
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED
import argparse
import json
import os
import sqlite3

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'aeo-ts-data'


def snapshot(folder):
    if not (DATA / 'tracking.sqlite').is_file():
        raise RuntimeError('未找到本地数据库')
    target = folder / 'tracking.sqlite'
    with closing(sqlite3.connect((DATA / 'tracking.sqlite').as_uri() + '?mode=ro', uri=True)) as src, \
         closing(sqlite3.connect(target)) as db:
        src.backup(db)
        if db.execute("SELECT 1 FROM jobs WHERE status IN ('pending','running','pausing')").fetchone():
            raise RuntimeError('请等待任务结束或暂停完成后再备份')
        db.execute('PRAGMA journal_mode=DELETE')
        # Resolve old absolute paths only inside the copy, never in the live database.
        for rowid, run, raw in db.execute('SELECT rowid,run_id,raw_path FROM samples WHERE raw_path IS NOT NULL').fetchall():
            rel = Path('runs', run, 'raw', Path(raw).name).as_posix()
            db.execute('UPDATE samples SET raw_path=? WHERE rowid=?', (rel, rowid))
        db.commit()
        if db.execute('PRAGMA integrity_check').fetchall() != [('ok',)] or db.execute('PRAGMA foreign_key_check').fetchone():
            raise RuntimeError('数据库完整性检查失败')
        summary = db.execute("SELECT date,run_id,count(*) FROM samples JOIN runs ON runs.id=samples.run_id WHERE status='completed' GROUP BY run_id").fetchall()
        files = {}
        for attempt, run, key, kind in db.execute("SELECT id,run_id,sample_key,kind FROM attempts WHERE status='completed'"):
            raw = DATA / 'runs' / run / 'raw' / (attempt + '.json')
            raw.resolve().relative_to(DATA.resolve())
            content = raw.read_bytes()
            item = json.loads(content)
            if (item['attemptId'], item['runId'], item['key'], item['kind']) != (attempt, run, key, kind):
                raise RuntimeError('原始响应与数据库不符')
            files[raw.relative_to(DATA).as_posix()] = content
        for (raw,) in db.execute("SELECT raw_path FROM samples WHERE status='completed'"):
            if raw not in files:
                raise RuntimeError('缺少已完成样本的原始响应')
        print('批次', summary, '已核对响应', len(files))
    files['tracking.sqlite'] = target.read_bytes()
    return files


def pack(private):
    os.umask(0o077)
    out = ROOT / ('backups' if private else 'dist')
    out.mkdir(exist_ok=True)
    name = datetime.now().strftime('aeo-private-%Y%m%d-%H%M%S') if private else 'aeo-tracking-docker'
    dest = out / (name + '.zip')
    if private and dest.exists():
        raise FileExistsError(dest)
    with TemporaryDirectory(dir=out) as tmp:
        stage = Path(tmp)
        bundle = stage / dest.name
        # Only the runtime files listed here can enter the portable image.
        public = ['brand.json', 'pnpm-workspace.yaml', 'scripts/start.mjs', 'scripts/container.mjs',
                  'apps/api/dist/index.js', 'apps/worker/dist/index.js']
        client = ROOT / 'apps/web/dist/client'
        if not (client / '_shell.html').is_file():
            raise RuntimeError('请先运行 pnpm build')
        public += [p.relative_to(ROOT).as_posix() for p in sorted(client.rglob('*'))
                   if p.is_file() and p.suffix in {'.js', '.css', '.html', '.svg', '.woff2'}]
        runtime = (ROOT / 'Dockerfile').read_text().split('\nFROM ', 1)[1]
        dockerfile = 'FROM ' + runtime.replace('COPY --from=build ', 'COPY ').replace('/app/', './')
        with ZipFile(bundle, 'w', ZIP_DEFLATED) as archive:
            for path in public + ['compose.yaml', 'DOCKER.md']:
                archive.write(ROOT / path, path)
            archive.writestr('Dockerfile', dockerfile)
            archive.writestr('.dockerignore', '**\n' + ''.join('!' + path + '\n' for path in public))
            if private:
                for rel, data in snapshot(stage).items():
                    archive.writestr('aeo-ts-data/' + rel, data)
                prompts = out / 'prompts-v2.md'
                if prompts.is_file() and not prompts.is_symlink():
                    archive.write(prompts, prompts.name)
        with ZipFile(bundle) as archive:
            if archive.testzip() is not None:
                raise RuntimeError('压缩包校验失败')
        bundle.replace(dest)
        print(dest, dest.stat().st_size, 'bytes', sha256(dest.read_bytes()).hexdigest())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--private', action='store_true', help='包含本机题库和采集数据，请勿上传')
    pack(parser.parse_args().private)
