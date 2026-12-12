import os,json,urllib.request,uuid,sys
K=open(os.path.expanduser('~/.elevenlabs-key')).read().strip()
b=uuid.uuid4().hex; f=open('a.mp3','rb').read()
body=(f'--{b}\r\nContent-Disposition: form-data; name="model_id"\r\n\r\nscribe_v1\r\n--{b}\r\nContent-Disposition: form-data; name="language_code"\r\n\r\nru\r\n--{b}\r\nContent-Disposition: form-data; name="file"; filename="a.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n').encode()+f+f'\r\n--{b}--\r\n'.encode()
r=json.load(urllib.request.urlopen(urllib.request.Request('https://api.elevenlabs.io/v1/speech-to-text',data=body,headers={'xi-api-key':K,'Content-Type':'multipart/form-data; boundary='+b}),timeout=300))
json.dump(r,open('stt.json','w',encoding='utf-8'),ensure_ascii=False)
print(r['text'])
