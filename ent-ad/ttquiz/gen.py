import json, os, urllib.request, sys
K = open(os.path.expanduser('~/.elevenlabs-key')).read().strip()
VID, MODEL = "wbGUrCE6cHpRbU9idaMy", "eleven_v3"  # Adi
SAY = {"1718 жылы":"Бір мың жеті жүз он сегізінші жылы","1841 жылы":"Бір мың сегіз жүз қырық бірінші жылы","1935 жылы":"Бір мың тоғыз жүз отыз бесінші жылы","1989 жылғы":"Бір мың тоғыз жүз сексен тоғызыншы жылғы","1943 жылы":"Бір мың тоғыз жүз қырық үшінші жылы","1993 жылы":"Бір мың тоғыз жүз тоқсан үшінші жылы","1833 жылы":"Бір мың сегіз жүз отыз үшінші жылы","1991 жылы":"Бір мың тоғыз жүз тоқсан бірінші жылы","1706–1778 жылдары":"Бір мың жеті жүз алтыншы жылдан бір мың жеті жүз жетпіс сегізінші жылға дейін","1881–1883 жылдары":"Бір мың сегіз жүз сексен бірінші — сексен үшінші жылдары","100 жылдығына":"жүз жылдығына","КОКП Саяси бюросынан":"Кеңес Одағы Коммунистік партиясының Саяси бюросынан"}
SAY.update({"XVIII ғасырдың 40–50-жылдары":"Он сегізінші ғасырдың қырқыншы-елуінші жылдары","1860 жылдардың":"Бір мың сегіз жүз алпысыншы жылдардың","50-жылдардың":"Елуінші жылдардың"})  # kk15
def tts(text, f):
    if os.path.exists(f) and os.path.getsize(f) > 2000: return
    b = json.dumps({"text": text, "model_id": MODEL, "language_code": "kk",
                    "voice_settings": {"stability": 0.5, "similarity_boost": 0.75, "style": 0.3}}, ensure_ascii=False).encode()
    r = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{VID}?output_format=mp3_44100_128", data=b,
                               headers={"xi-api-key": K, "Content-Type": "application/json; charset=utf-8"})
    open(f, "wb").write(urllib.request.urlopen(r, timeout=120).read()); print(f, os.path.getsize(f))
Z = json.load(open("quiz.json", encoding="utf-8"))
tts("Ал, бәрекелді! Тарихтан тағы екі мың төрт жүз сұрақ бар. Сілтеме профильде!", "out.mp3")
# kk12: призывы посреди ролика — после 2-го вопроса лайк, после 3-го «досыңа жібер»
for _n in json.load(open("quiz.json", encoding="utf-8")):
    if _n in ("kk12", "kk13"):
        os.makedirs(_n, exist_ok=True)
        tts("Лайк басуды ұмытпа!", f"{_n}/m1.mp3")
        tts("Мұны досыңа жібер — ол білер ме екен?", f"{_n}/m2.mp3")
for name, z in Z.items():
    os.makedirs(name, exist_ok=True)
    for i, q in enumerate(z["qs"], 1):
        v = q["q"]
        for k, s in SAY.items(): v = v.replace(k, s)
        tts(v, f"{name}/q{i}.mp3"); tts(q["a"], f"{name}/a{i}.mp3")
    json.dump({"tag": z["tag"], "topic": z["topic"], "qs": [{k: q[k] for k in ("q", "o", "c")} for q in z["qs"]]},
              open(f"{name}/qz.json", "w", encoding="utf-8"), ensure_ascii=False)
print("ok")
