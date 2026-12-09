# Варианты мема «вайбкодер» для пробных рилсов: другой кусок me.mov + другая подпись-хук на первые 4.7 с, плюс ключи внизу.
# python trial.py → ../trial/vc_t{B,C,D}.mp4
import subprocess, os
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
CUT = 4.667
KEYS = 'вайбкодинг · вайбкодер · нейросети · ИИ · Claude · стартап · программист · IT юмор · AI · бизнес'
V = {  # id: (откуда в me.mov, подпись)
    'B': (2.0, 'Мама: чем ты\\Nзанимаешься?\\NЯ, вайбкодер:'),
    'C': (11.0, 'Вайбкодер в 3 ночи,\\Nкогда пришла\\Nновая идея:'),
    'D': (6.0, 'Когда Claude написал\\Nвесь код за 5 минут,\\Nа ты уже фаундер:'),
}
tm = "zscale=tin=arib-std-b67:min=bt2020nc:pin=bt2020:t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p"
os.makedirs('../trial', exist_ok=True)
for k, (me, txt) in V.items():
    open(f'../trial/{k}.ass', 'w', encoding='utf-8').write(r"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: C,Arial Black,54,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,5,0,5,60,60,0,1
Style: Keys,Arial,30,&H70FFFFFF,&H70FFFFFF,&H90000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,30,30,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + f"Dialogue: 0,0:00:00.00,0:00:04.66,C,,0,0,0,,{{\\pos(540,1340)}}{txt}\nDialogue: 0,0:00:00.00,0:01:00.00,Keys,,0,0,0,,{KEYS}\n")
    fc = (f"[0:v]trim={me}:{me + CUT},setpts=PTS-STARTPTS,{tm},scale=1080:1920,fps=30,setsar=1[a];"
          f"[1:v]trim={CUT},setpts=PTS-STARTPTS,scale=1080:1920:flags=lanczos,fps=30,format=yuv420p,setsar=1[b];"
          f"[a][b]concat=n=2:v=1:a=0,subtitles=../trial/{k}.ass:fontsdir=C\\\\:/Windows/Fonts[v]")
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-i', 'me.mov', '-i', 'ref.mp4', '-filter_complex', fc,
                    '-map', '[v]', '-map', '1:a', '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-c:a', 'aac', '-b:a', '192k',
                    '-map_metadata', '-1', '-movflags', '+faststart', '-shortest', f'../trial/vc_t{k}.mp4'], check=True)
    print('ok', k)
