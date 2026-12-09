# «Когда перешёл с Клода на Дипсик» — пробные рилсы (09.12.2026): быстрее ×1.2 / ×1.35 / ×1.5, ключи внизу.
# HDR (HLG) → SDR тонмаппингом. python trial.py → trial/ds_t{B,C,D}.mp4
import subprocess, os
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
KEYS = 'Claude · DeepSeek · нейросети · ИИ · AI · юмор · ChatGPT · вайбкодинг · программист · IT'
tm = "zscale=tin=arib-std-b67:min=bt2020nc:pin=bt2020:t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p"
os.makedirs('trial', exist_ok=True)
open('trial/keys.ass', 'w', encoding='utf-8').write(r"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Keys,Arial,28,&H70FFFFFF,&H70FFFFFF,&H90000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,30,30,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + f"Dialogue: 0,0:00:00.00,0:01:00.00,Keys,,0,0,0,,{KEYS}\n")
for k, sp in {'B': 1.2, 'C': 1.35, 'D': 1.5}.items():
    fc = f"[0:v]{tm},setpts=PTS/{sp},fps=30,subtitles=trial/keys.ass[v];[0:a]atempo={sp}[a]"
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', 'deepsik_vertical.mp4', '-filter_complex', fc, '-map', '[v]', '-map', '[a]',
                    '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-c:a', 'aac', '-b:a', '192k',
                    '-map_metadata', '-1', '-movflags', '+faststart', f'trial/ds_t{k}.mp4'], check=True)
    print('ok', k)
