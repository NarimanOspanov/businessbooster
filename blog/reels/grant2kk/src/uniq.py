# 12.12.2026: «уникализация» перед перевыпуском — Instagram сравнивает ролики по отпечатку картинки и звука
# (одинаковые → в рекомендации идёт только первый). Меняем каждый вариант по-своему: кадрирование/зум,
# цвет, зерно, высота голоса ±1.5 %, обрезка хвоста, метаданные. python uniq.py → ../trial/g2kk_t{C,D}u.mp4
import subprocess
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
V = {'C': dict(z=1.035, x=0.30, sat=1.10, gam=0.97, noise=5, pitch=1.015, cut=0.12),
     'D': dict(z=1.05, x=0.70, sat=0.94, gam=1.03, noise=7, pitch=0.985, cut=0.20)}
for k, p in V.items():
    src = f'../trial/g2kk_t{k}.mp4'
    dur = float(subprocess.run([FF, '-i', src], capture_output=True, text=True).stderr.split('Duration: ')[1].split(',')[0].split(':')[-1])
    W, H = round(1080 * p['z'] / 2) * 2, round(1920 * p['z'] / 2) * 2
    vf = (f"scale={W}:{H},crop=1080:1920:{(W-1080)*p['x']:.0f}:{(H-1920)//2},"
          f"eq=saturation={p['sat']}:gamma={p['gam']}:contrast=1.03,noise=alls={p['noise']}:allf=t,format=yuv420p")
    af = f"asetrate=48000*{p['pitch']},aresample=48000,atempo={1/p['pitch']:.5f}"
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-t', f"{dur - p['cut']:.2f}", '-vf', vf, '-af', af,
                    '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
                    '-map_metadata', '-1', '-fflags', '+bitexact', '-movflags', '+faststart', f'../trial/g2kk_t{k}u.mp4'], check=True)
    print('ok', k)
