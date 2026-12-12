# 12.12.2026: казахская версия по схеме ru_2 (залетел: 1.3k просмотров, 41 коммент): старт со слов «Pinduoduo-дан Claude арқылы қалай сауда жасау…»,
# ×1.07, крупнее, свой заголовок, затем уникализация (зум/сдвиг, цвет, зерно, высота голоса, обрезка). python kk3.py → kk_3.mp4
import subprocess
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
SRC, SS, SP = '../pdd_kk/pdd_kk_v1.mp4', 6.32, 1.07
KEYS = 'Pinduoduo · Пиндуодуо · Claude · ЖИ · нейрожелі · Қытайдан тауар · онлайн сауда · үнемдеу · AI агент · Қазақстан'
TITLE = 'Claude Pinduoduo-дан\\Nтауарды өзі іздейді'
p = dict(z=1.12, x=0.6, y=0.55, sat=0.95, gam=1.03, noise=3, pitch=0.985, cut=0.25)
open('kk3.ass', 'w', encoding='utf-8').write("""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Title,Arial,66,&H00FFFFFF,&H00FFFFFF,&H00E04A1E,&H00E04A1E,-1,0,0,0,100,100,0,0,3,18,0,8,60,60,150,1
Style: Keys,Arial,30,&H70FFFFFF,&H70FFFFFF,&H90000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,30,30,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:05:00.00,Keys,,0,0,0,,""" + KEYS + """
Dialogue: 1,0:00:00.00,0:00:03.00,Title,,0,0,0,,{\\fad(0,250)}""" + TITLE + "\n")
dur = float(subprocess.run([FF, '-i', SRC], capture_output=True, text=True).stderr.split('Duration: ')[1].split(',')[0].split(':')[-1])
T = (dur - SS) / SP - p['cut']
W, H = round(1080 * p['z'] / 2) * 2, round(1920 * p['z'] / 2) * 2
vf = (f"setpts=PTS/{SP},scale={W}:{H},crop=1080:1920:{(W-1080)*p['x']:.0f}:{(H-1920)*p['y']:.0f},"
      f"eq=saturation={p['sat']}:gamma={p['gam']}:contrast=1.03,noise=alls={p['noise']}:allf=t,"
      f"subtitles=kk3.ass:fontsdir=C\\\\:/Windows/Fonts,format=yuv420p")
af = f"asetrate=48000*{p['pitch']},aresample=48000,atempo={SP/p['pitch']:.5f}"
subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-ss', str(SS), '-i', SRC, '-t', f'{T:.2f}', '-vf', vf, '-af', af,
                '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
                '-map_metadata', '-1', '-fflags', '+bitexact', '-movflags', '+faststart', 'kk_3.mp4'], check=True)
print('ok', round(T, 2))
