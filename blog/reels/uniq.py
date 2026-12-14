# Уникализация рилса: N копий с разными зумом, кадрированием, скоростью, цветом, звуком и чистыми метаданными.
# Как @oh_reels_bot, только свои параметры и без лимитов.
#   python blog/reels/uniq.py <видео> [N=3] [seed=1]
# Выход: рядом с исходником, папка uniq/<имя>_uN.mp4. Копия с одним seed и номером всегда одинаковая.
import os, random, subprocess, sys, json

FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'


def probe(src):
    out = subprocess.run([FF, '-hide_banner', '-i', src], capture_output=True, text=True, encoding='utf-8', errors='ignore').stderr
    hdr = 'arib-std-b67' in out or 'smpte2084' in out
    audio = 'Audio:' in out
    return hdr, audio


def copy(src, dst, rnd):
    hdr, audio = probe(src)
    zoom = rnd.uniform(1.03, 1.06)                    # увеличение 3–6 %
    ox, oy = rnd.uniform(0.2, 0.8), rnd.uniform(0.2, 0.8)  # куда сдвинут кроп (доля от лишнего)
    speed = rnd.choice([-1, 1]) * rnd.uniform(0.015, 0.03) + 1   # темп ±1.5–3 %
    bright, contr, sat = rnd.uniform(0.01, 0.04), rnd.uniform(1.02, 1.06), rnd.uniform(1.05, 1.15)
    gamma = rnd.uniform(0.96, 1.04)
    noise = rnd.randint(2, 4)                         # едва заметное зерно меняет каждый кадр
    flip_hue = rnd.uniform(-4, 4)                     # сдвиг оттенка в градусах
    v = []
    if hdr:  # HLG/PQ с телефона → обычный SDR (как у бота), иначе Instagram сам «сплющит» цвет
        v.append('zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p')
    v += [
        f'scale=iw*{zoom:.4f}:ih*{zoom:.4f}',
        f'crop=iw/{zoom:.4f}:ih/{zoom:.4f}:(iw-iw/{zoom:.4f})*{ox:.3f}:(ih-ih/{zoom:.4f})*{oy:.3f}',
        'scale=1080:1920:flags=lanczos,setsar=1',
        f'eq=brightness={bright:.3f}:contrast={contr:.3f}:saturation={sat:.3f}:gamma={gamma:.3f}',
        f'hue=h={flip_hue:.2f}',
        f'noise=alls={noise}:allf=t',
        f'setpts=PTS/{speed:.4f}',
        'fps=30',
    ]
    cmd = [FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-map_metadata', '-1', '-map_chapters', '-1', '-vf', ','.join(v)]
    if audio:
        cmd += ['-af', f'atempo={speed:.4f},aresample=48000,volume={rnd.uniform(0.95, 1.05):.3f}', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000']
    cmd += ['-c:v', 'libx264', '-preset', 'medium', '-crf', str(rnd.randint(19, 21)), '-maxrate', '10M', '-bufsize', '20M', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
            '-metadata', 'creation_time=', dst]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='ignore')
    if r.returncode:
        # нет zscale в сборке ffmpeg — делаем без перевода HDR
        if hdr and 'zscale' in r.stderr:
            cmd[cmd.index('-vf') + 1] = ','.join(v[1:])
            r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='ignore')
        if r.returncode:
            raise SystemExit(r.stderr[-800:])
    return dict(zoom=round(zoom, 3), speed=round(speed, 3), bright=round(bright, 3), contr=round(contr, 3), sat=round(sat, 3), hue=round(flip_hue, 1), hdr=hdr)


if __name__ == '__main__':
    src = sys.argv[1]
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    seed = int(sys.argv[3]) if len(sys.argv) > 3 else 1
    out = os.path.join(os.path.dirname(os.path.abspath(src)), 'uniq')
    os.makedirs(out, exist_ok=True)
    base = os.path.splitext(os.path.basename(src))[0]
    for i in range(1, n + 1):
        rnd = random.Random(f'{base}:{seed}:{i}')
        dst = os.path.join(out, f'{base}_u{i}.mp4')
        print(os.path.basename(dst), json.dumps(copy(src, dst, rnd), ensure_ascii=False), flush=True)
