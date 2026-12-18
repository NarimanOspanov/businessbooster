# Расшифровка дублей с таймкодами слов (ElevenLabs scribe_v1, ru): raw/<name>.mp4 → raw/<name>.json
# python stt.py [name ...]   (без аргументов — все mp4 без json)
import os, json, sys, uuid, subprocess, urllib.request, glob, concurrent.futures as cf
FF = 'C:/Users/nariman_ospanov/Downloads/bbooster/node_modules/ffmpeg-static/ffmpeg.exe'
K = open(os.path.expanduser('~/.elevenlabs-key')).read().strip()
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'raw')
def one(n):
    mp4, js, mp3 = f'{D}/{n}.mp4', f'{D}/{n}.json', f'{D}/{n}.mp3'
    if os.path.exists(js): return n, 'skip'
    subprocess.run([FF, '-v', 'error', '-y', '-i', mp4, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', mp3], check=True)
    b = uuid.uuid4().hex; f = open(mp3, 'rb').read()
    body = (f'--{b}\r\nContent-Disposition: form-data; name="model_id"\r\n\r\nscribe_v1\r\n--{b}\r\nContent-Disposition: form-data; name="language_code"\r\n\r\nru\r\n--{b}\r\nContent-Disposition: form-data; name="file"; filename="a.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n').encode() + f + f'\r\n--{b}--\r\n'.encode()
    r = json.load(urllib.request.urlopen(urllib.request.Request('https://api.elevenlabs.io/v1/speech-to-text', data=body, headers={'xi-api-key': K, 'Content-Type': 'multipart/form-data; boundary=' + b}), timeout=300))
    json.dump(r, open(js, 'w', encoding='utf-8'), ensure_ascii=False)
    return n, r['text']
names = sys.argv[1:] or [os.path.basename(p)[:-4] for p in sorted(glob.glob(D + '/*.mp4'))]
with cf.ThreadPoolExecutor(4) as ex:
    for n, t in ex.map(one, names): print('==', n, '|', t, flush=True)
