# Варианты рилсов рубрик (18.12.2026). hook/body: take = raw/<take>.mp4; from/to — фраза начала/конца; cut — вырезать фразы.
# scenes: (regex по слову тела, сцена сайта) — сцена начинается на первом таком слове после предыдущей.
GUIDE = 'https://openschool.work/stazhirovki/'
UNFPA = 'https://www.unfpa.org/jobs/global-internship-roster-2026'
HH_WOW = 'https://hh.ru/vacancy/140318715'
cta = lambda n, small: {'big': f'Напиши <i>{n}</i><br>в комментариях', 'small': small}
FIX_NUM = [(r'^Sky$', 'Sky'), (r'^FS$', 'Эфес'), (r'^BA$', 'BI')]
V = {
    # «Стажировки без опыта» — сплит: сверху наш гид /stazhirovki/ с подсветкой компаний, снизу голова. Сумму BI Group не называем (просьба 18.12).
    'sk_A': dict(lay='split', speed=1.12, title='Стажировки\\Nбез опыта',
                 hook=dict(take='skh_1', **{'from': 'Нет опыта?', 'to': 'прямо сейчас.'}),
                 body=dict(take='sk_3', cut=['160 тысяч тенге на руки.']),
                 fix=FIX_NUM, cta=cta(202, 'пришлю гид в директ'),
                 scenes=[(r'^air$', dict(url=GUIDE, marks=['Стажёр по обслуживанию пассажиров в аэропорту'], note='✈️ Air Astana: аэропорт, дизайн, видео')),
                         (r'^bi$', dict(url=GUIDE, marks=['Стажёр: инженер проекта / ПТО / мастер'], note='🏗 BI Group: инженеры в 8 городах')),
                         (r'^kcell$', dict(url=GUIDE, marks=['Winter Camp: аналитик данных / кибербезопасность'], note='📶 Kcell и Beeline: данные, кибербез')),
                         (r'^andersen$', dict(url=GUIDE, marks=['Trainee: QA, JavaScript, React, .NET, Android, iOS, Go'], note='💻 Andersen: обучение + проекты')),
                         (r'^danone$', dict(url=GUIDE, marks=['Стажёр в маркетинг, юр. департамент, ценообразование, качество'], note='🥛 Danone, Nestlé, Эфес: маркетинг')),
                         (r'^ernst$', dict(url=GUIDE, marks=['Intern: оценка бизнеса, международные налоги, аудит'], note='📊 EY и KPMG: для финансистов')),
                         (r'^онлайн', dict(url=GUIDE, marks=['Онлайн и международные программы'], note='🌍 ООН, CERN, Google, Всемирный банк')),
                         (r'^собрал$', dict(url=GUIDE, marks=['Где-то офлайн в Казахстане, где-то онлайн из любой точки.'], note='📘 всё в одном гиде')),
                         (r'^напиши$', dict(url=GUIDE, marks=[], cta=True))]),
    # Стажировки №1 UNFPA — сайт на весь экран + голова в круге слева сверху
    'st1_A': dict(lay='pip', speed=1.12, title='Меньше 2 недель —\\Nи набор в ООН закроется',
                  hook=dict(take='st1h_1', **{'from': 'Осталось', 'to': 'стажёров ООН.'}),
                  body=dict(take='st1_2'), cta=cta(1, 'пришлю ссылку и что подготовить'),
                  scenes=[(r'^unfpa$', dict(url=UNFPA, marks=['Global Internship Roster 2026'], note='🇺🇳 UNFPA — фонд ООН')),
                          (r'^собирают$', dict(url=UNFPA, marks=['Internship opportunities with UNFPA in 2026.'], z=1.15, note='📋 общая база стажёров')),
                          (r'^офисы$', dict(url=UNFPA, marks=['Multiple'], z=1.3, note='🌍 офисы по всему миру')),
                          (r'^подаешь$', dict(url=UNFPA, marks=['Apply Now'], z=1.3, note='✍️ одна заявка — во все офисы')),
                          (r'^подходят$', dict(url=UNFPA, marks=['Have recently graduated with a university degree'], note='🎓 студенты и выпускники')),
                          (r'^успеть$', dict(url=UNFPA, marks=['31 December 2026 23:59'], z=1.35, note='⏰ до 31 декабря')),
                          (r'^напиши$', dict(url=UNFPA, marks=[], cta=True))]),
    # Необычная удалёнка №101 WoW — чередование: страница вакансии hh на весь экран / голова на весь экран
    'nu1_A': dict(lay='alt', speed=1.12, title='Тебе заплатят\\Nза World of Warcraft',
                  hook=dict(take='nu1h_1', **{'from': 'Тебе заплатят', 'to': 'в Warcraft.'}),
                  body=dict(take='nu1_2', **{'to': 'на вакансию.'}, cut=['посреди,']),
                  fix=[(r'^Sky$', 'Sky')], cta=cta(101, 'пришлю ссылку на вакансию'),
                  scenes=[(r'^компания$', dict(url=HH_WOW, marks=['Геймер / Исполнитель заказов (World of Warcraft: Forever)'], note='🎮 Skycoach ищет игроков в WoW')),
                          (r'^задача$', dict(url=HH_WOW, marks=['Прокачка персонажей клиентов до капа, прокачка профессий, сбор гира.'], note='⚔️ прокачка и рейды')),
                          (r'^нужен$', dict(url=HH_WOW, marks=['можешь играть от 4 часов в день', 'есть Discord и микрофон'], note='🖥 ПК, Discord, от 4 часов в день')),
                          (r'^опыт$', dict(url=HH_WOW, marks=['120 000', 'не требуется'], z=1.2, focus='120 000', note='💸 до 120 000 ₽ · опыт не нужен')),
                          (r'^напиши$', dict(url=HH_WOW, marks=[], cta=True))]),
    # Стажировки №2 MLH — только голова с наездами
    'st2_A': dict(lay='face', speed=1.12, title='Стажировка через месяц —\\Nподать ещё можно',
                  hook=dict(take='st2h_3', **{'from': 'Стажировка стартует', 'to': 'ещё две недели.'}),
                  body=dict(take='st2_5')),
}
