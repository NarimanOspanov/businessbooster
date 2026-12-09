# Варианты «10 стилей анимации Claude» для пробных рилсов (09.12.2026): другое начало + ключи внизу.
# B — сразу с «Claude рисует их кодом» (3.6 с); C — сразу к стилям (6.2 с, «Неон…»);
# D — тизер «Все 10 промптов бесплатно» (15.3–17.3), потом с 3.6, ×1.08.  python trial.py → trial/st_t{B,C,D}.mp4
import subprocess, os
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
SRC = 'styles10_myvoice_comment.mp4'
KEYS = 'Claude · нейросети · ИИ · анимация · рилсы · промпты · AI · вайбкодинг · дизайн · контент'
os.makedirs('trial', exist_ok=True)
open('trial/keys.ass', 'w', encoding='utf-8').write(r"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Keys,Arial,28,&H60505050,&H60505050,&H00FFFFFF,&H00000000,0,0,0,0,100,100,0,0,1,0,0,2,30,30,36,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + f"Dialogue: 0,0:00:00.00,0:01:00.00,Keys,,0,0,0,,{KEYS}\n")
def seg(i, a, b): return f"[0:v]trim={a}:{b},setpts=PTS-STARTPTS[v{i}];[0:a]atrim={a}:{b},asetpts=PTS-STARTPTS[a{i}];"
V = {'B': [(3.6, 21.9)], 'C': [(6.2, 21.9)], 'D': [(15.3, 17.3), (3.6, 21.9)]}
for k, parts in V.items():
    fc = ''.join(seg(i, a, b) for i, (a, b) in enumerate(parts))
    n = len(parts)
    fc += ''.join(f'[v{i}][a{i}]' for i in range(n)) + f'concat=n={n}:v=1:a=1[cv][ca];'
    sp = 1.08 if k == 'D' else 1.0
    fc += f"[cv]setpts=PTS/{sp},subtitles=trial/keys.ass[v];[ca]atempo={sp}[a]"
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', SRC, '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
                    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-r', '30', '-c:a', 'aac', '-b:a', '192k',
                    '-map_metadata', '-1', '-movflags', '+faststart', f'trial/st_t{k}.mp4'], check=True)
    print('ok', k)
