# КАЗАХСКИЕ варианты pdd_kk_v1 (основа trial.py) для пробных рилсов (Trial reels): разные первые секунды + полоска ключевых слов внизу (под интерфейсом Instagram).
# python trial_kk.py → ../../pdd_kk/trial/kk_t{A..D}.mp4
import subprocess, os
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
SRC = '../../pdd_kk/pdd_kk_v1.mp4'
OUT = '../../pdd_kk/trial'
os.makedirs(OUT, exist_ok=True)
KEYS = 'Pinduoduo · Пиндуодуо · Claude · ЖИ · нейрожелі · Қытайдан тауар · онлайн сауда · үнемдеу · AI агент · Қазақстан'
# id: (старт в pdd_v1, скорость, зум, заголовок на первые 3 с)
V = {
    'A': (0.0, 1.00, 1.00, None),                                                      # чужой хук @besk_dg
    'B': (6.32, 1.00, 1.00, 'Pinduoduo-дан Claude арқылы\\Nқалай сауда жасау керек'),   # без хука
    'C': (6.32, 1.07, 1.06, 'Claude Pinduoduo-дан\\Nең арзанын табады'),              # быстрее, крупнее
    'D': (9.76, 1.00, 1.00, 'Pinduoduo + Claude:\\Nқалай қосу керек'),               # сразу сплит
}
HEAD = """[Script Info]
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
"""
for k, (ss, sp, z, title) in V.items():
    ev = ['Dialogue: 0,0:00:00.00,0:05:00.00,Keys,,0,0,0,,' + KEYS]
    if title: ev.append(f'Dialogue: 1,0:00:00.00,0:00:03.00,Title,,0,0,0,,{{\\fad(0,250)}}{title}')
    open(f'{OUT}/{k}.ass', 'w', encoding='utf-8').write(HEAD + '\n'.join(ev) + '\n')
    vf = []
    if z != 1: vf.append(f'scale=iw*{z}:ih*{z},crop=1080:1920')
    if sp != 1: vf.append(f'setpts=PTS/{sp}')
    vf.append(f'subtitles=../../pdd_kk/trial/{k}.ass:fontsdir=C\\\\:/Windows/Fonts')
    af = [f'atempo={sp}'] if sp != 1 else ['anull']
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-ss', str(ss), '-i', SRC, '-vf', ','.join(vf), '-af', ','.join(af),
                    '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
                    '-map_metadata', '-1', '-movflags', '+faststart', f'{OUT}/kk_t{k}.mp4'], check=True)
    print('ok', k)
