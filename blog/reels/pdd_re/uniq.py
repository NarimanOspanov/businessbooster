# 12.12.2026: перевыпуск двух лучших рилсов Pinduoduo + Claude (ru C — 17.5k, kk D — 34.6k) в 2 уникализированных версиях каждый:
# свой зум/сдвиг, цвет, зерно, скорость, высота голоса, обрезка начала и конца, без метаданных. python uniq.py → ru_1/ru_2/kk_1/kk_2.mp4
import subprocess
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
SRC = {'ru': '../pdd/trial/pdd_tC.mp4', 'kk': '../pdd_kk/trial/kk_tD.mp4'}
V = {'1': dict(z=1.04, x=0.25, y=0.4, sat=1.08, gam=0.97, noise=4, sp=1.03, pitch=1.02, ss=0.08, cut=0.15),
     '2': dict(z=1.06, x=0.75, y=0.6, sat=0.93, gam=1.04, noise=3, sp=0.98, pitch=0.98, ss=0.15, cut=0.25)}
for lang, src in SRC.items():
    dur = float(subprocess.run([FF, '-i', src], capture_output=True, text=True).stderr.split('Duration: ')[1].split(',')[0].split(':')[-1])
    for k, p in V.items():
        W, H = round(1080 * p['z'] / 2) * 2, round(1920 * p['z'] / 2) * 2
        vf = (f"scale={W}:{H},crop=1080:1920:{(W-1080)*p['x']:.0f}:{(H-1920)*p['y']:.0f},setpts=PTS/{p['sp']},"
              f"eq=saturation={p['sat']}:gamma={p['gam']}:contrast=1.03,noise=alls={p['noise']}:allf=t,format=yuv420p")
        af = f"asetrate=48000*{p['pitch']},aresample=48000,atempo={p['sp']/p['pitch']:.5f}"
        subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-ss', str(p['ss']), '-t', f"{dur - p['ss'] - p['cut']:.2f}", '-i', src, '-vf', vf, '-af', af,
                        '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
                        '-map_metadata', '-1', '-fflags', '+bitexact', '-movflags', '+faststart', f'{lang}_{k}.mp4'], check=True)
        print('ok', lang, k)
