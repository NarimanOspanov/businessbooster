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

# Стажировки №3–10 (18.12.2026, вторая партия). Раскладки чередуются.
CERN = 'https://careers.cern/summer'; OUTR = 'https://www.outreachy.org/'; MPI = 'https://www.migrationpolicy.org/about/work-with-us/internships'
LFX = 'https://mentorship.lfx.linuxfoundation.org/'; SOB = 'https://www.summerofbitcoin.org/'; GSOC = 'https://summerofcode.withgoogle.com/'
BLUE = 'https://traineeships.ec.europa.eu/'
S = lambda u, m, note, **k: dict(url=u, marks=[m] if m else [], note=note, **k)
END = lambda u: (r'^напиши$', dict(url=u, marks=[], cta=True))
V.update({
    'st3_A': dict(lay='split', title='Лето рядом\\Nс адронным коллайдером',
                  hook=dict(take='st3h_6', **{'from': 'Как провести', 'to': 'коллайдером?'}),
                  body=dict(take='st3_7'), cta=cta(3, 'пришлю ссылку с описанием'),
                  scenes=[(r'^cern$', S(CERN, 'Join CERN for an unforgettable summer!', '🔬 CERN, Женева: лето для студентов')),
                          (r'^каждое$', S(CERN, 'particle physics, engineering, and computing', '⚛️ физики, инженеры, программисты')),
                          (r'^казахстан$', S(CERN, 'Eligibility Criteria', '🌍 отдельный трек для стран вне CERN')),
                          (r'^нужны$', S(CERN, 'A contract of association of 8 to 13 weeks', '📄 резюме, письмо, рекомендации')),
                          (r'^прошлом$', S(CERN, 'A 94 CHF per calendar day net subsistence allowance', '💶 94 CHF в день · заявки до конца января')),
                          END(CERN)]),
    'st4_A': dict(lay='pip', title='$7 000 за стажировку —\\Nподать можно всего неделю',
                  hook=dict(take='st4h_8', **{'from': '7 тысяч', 'to': 'неделя.'}),
                  body=dict(take='st4_9'), cta=cta(4, 'пришлю ссылку, чтобы не пропустить'),
                  scenes=[(r'^outreachy$', S(OUTR, 'internships in open source', '💻 Outreachy — стажировки в open source')),
                          (r'^три$', S(OUTR, 'both interns and mentors work remotely', '🌍 3 месяца удалённо, личный ментор', z=1.1)),
                          (r'^всю$', S(OUTR, '$7,000 USD total internship stipend', '💵 $7 000 за всю стажировку', z=1.3)),
                          (r'^код$', S(OUTR, 'documentation, graphical design', '🎨 не только код: дизайн, документация')),
                          (r'^первые$', S(OUTR, 'Important dates', '✍️ заявки — начало февраля, одна неделя', z=1.2)),
                          END(OUTR)]),
    'st5_A': dict(lay='alt', title='Удалённая стажировка\\Nв США с оплатой',
                  hook=dict(take='st5h_10', **{'from': 'Американский', 'to': 'из Казахстана.'}),
                  body=dict(take='st5_11'), cta=cta(5, 'пришлю ссылку с описанием'),
                  scenes=[(r'^migration$', S(MPI, 'Young Scholars Program', '🇺🇸 Migration Policy Institute, Вашингтон')),
                          (r'^изучают$', S(MPI, 'Research Internships', '📚 миграция, образование, рынок труда')),
                          (r'^стажировка$', S(MPI, 'Internships are available both in person and remotely', '💻 можно удалённо, даже не из США')),
                          (r'^летний$', S(MPI, 'Summer Semester', '📅 лето: май–август · подача до 15 февраля', z=1.25)),
                          END(MPI)]),
    'st6_A': dict(lay='face', title='Всемирный банк\\Nберёт стажёров',
                  hook=dict(take='st6h_12', **{'from': 'Всемирный банк откроет', 'to': 'уже сейчас.'}),
                  body=dict(take='st6_13')),
    'st7_A': dict(lay='split', title='Linux Foundation платит\\Nза учёбу на проектах',
                  hook=dict(take='st7h_1', **{'from': 'Linux Foundation платит', 'to': 'реальных проектах.'}),
                  body=dict(take='st7_2'), cta=cta(7, 'пришлю ссылку с описанием'),
                  scenes=[(r'^lfx$', S(LFX, 'Learn open source by building it.', '🐧 LFX Mentorship от Linux Foundation')),
                          (r'^три$', S(LFX, 'Twelve weeks of scoped tasks with weekly reviews from your mentor.', '🧑‍🏫 3 месяца с ментором, удалённо')),
                          (r'^стипендия$', S(LFX, 'Amounts vary by program and country of residence.', '💵 стипендия зависит от страны')),
                          (r'^выбери$', S(LFX, 'Up to three applications per term.', '✅ до 3 заявок за срок')),
                          END(LFX)]),
    'st8_A': dict(lay='alt', title='Стажировка,\\Nгде платят в биткоинах',
                  hook=dict(take='st8h_3', **{'from': 'Стажировка, где', 'to': 'биткоинах.'}),
                  # в дубле оговорка «цифру семь» (это №7) — голос CTA глушим, номер 8 только на плашке
                  body=dict(take='st8_4', mute=['Напиши в комментариях цифру семь, пришлю ссылку с подробным описанием.']),
                  cta=cta(8, 'пришлю ссылку с описанием'),
                  scenes=[(r'^summer$', S(SOB, 'a global, online summer internship program', '₿ Summer of Bitcoin — летняя стажировка')),
                          (r'^ты$', S(SOB, 'Contribute to bitcoin projects', '🧑‍💻 open source проекты с ментором')),
                          (r'^стипендию$', S(SOB, 'Earn bitcoin as stipend', '💰 стипендия в биткоинах')),
                          (r'^заявки$', S(SOB, 'APPLICANTS', '📈 45 000+ заявок — готовься заранее', z=1.3)),
                          END(SOB)]),
    'st9_A': dict(lay='pip', title='Google платит студентам\\Nза лето в open source',
                  hook=dict(take='st9h_5', **{'from': 'Как получить', 'to': 'учёбу?'}),
                  body=dict(take='st9_6'), cta=cta(9, 'пришлю ссылку с описанием'),
                  scenes=[(r'^google$', S(GSOC, 'Google Summer of Code is a global, online program', '☀️ Google Summer of Code')),
                          (r'^три$', S(GSOC, '12+ week programming project under the guidance of mentors', '🧑‍🏫 12+ недель с ментором')),
                          (r'^заявки$', S(GSOC, 'Applications for GSoC contributors open', '📅 заявки 15–30 марта', z=1.2)),
                          (r'^но$', S(GSOC, 'The more conversations you have with the community', '💬 начни помогать проекту уже сейчас')),
                          END(GSOC)]),
    'st10_A': dict(lay='split', title='Стажировка в Еврокомиссии —\\Nвозраст не важен',
                   hook=dict(take='st10h_7', **{'from': 'Пять месяцев', 'to': 'не важен.'}),
                   body=dict(take='st10_1'), cta=cta(10, 'пришлю ссылку'),
                   scenes=[(r'^blue$', S(BLUE, 'What is the Blue Book Traineeship programme?', '🇪🇺 Blue Book — стажировка Еврокомиссии')),
                           (r'^пять$', S(BLUE, 'This five-month paid traineeship offers:', '🏛 5 месяцев в Брюсселе, оплачиваемая')),
                           (r'^ограничений$', S(BLUE, 'Whatever your background or ability, your perspective matters.', '👤 возраст не важен · квоты для не-ЕС')),
                           (r'^заявки$', S(BLUE, 'Registration for the October 2027 session', '📅 заявки 15 февраля – 12 марта', z=1.15)),
                           END(BLUE)]),
})

# 19.12: вторые варианты — нулевые трайлы 18.12 (лимит) + вторая версия «без опыта». Всё в pip (стабильнее всего), ×1.2, другие хуки.
WB = 'https://www.worldbank.org/ext/en/careers/talent-programs/wbg-pioneers'
B = lambda base, hook, title, **k: {**V[base], 'lay': 'pip', 'speed': 1.2, 'hook': hook, 'title': title, **k}
V.update({
    'sk_B': B('sk_A', dict(take='skh_1', **{'from': 'Air Astana,', 'to': 'без опыта.'}), 'Air Astana, Kcell, Danone\\Nберут стажёров без опыта'),
    'nu1_B': B('nu1_A', dict(take='nu1h_1', **{'from': 'Родители говорили,', 'to': 'смотри.'}), 'Родители говорили:\\Nигры — это не работа'),
    'st3_B': B('st3_A', dict(take='st3h_6', **{'from': '«Лето в', 'to': 'отдельный набор.'}), 'Лето в CERN —\\Nи для Казахстана есть набор'),
    'st5_B': B('st5_A', dict(take='st5h_10', **{'from': 'Удалённая стажировка', 'to': 'не нужно.'}), 'Стажировка в США —\\Nудалённо из Казахстана'),
    'st7_B': B('st7_A', dict(take='st7h_1', **{'from': 'Kubernetes,', 'to': 'платят.'}), 'Kubernetes и Linux:\\Nстажёрам ещё и платят'),
    'st8_B': B('st8_A', dict(take='st8h_3', **{'from': 'Летняя стажировка', 'to': 'реально.'}), 'Платят в биткоинах —\\Nэто реально'),
    'st6_B': {**B('st2_A', dict(take='st6h_12', **{'from': 'Стажировка во Всемирном банке звучит', 'to': 'каждый.'}), 'Всемирный банк:\\Nподать может каждый'),
              'body': dict(take='st6_13'), 'cta': cta(6, 'пришлю ссылку с подробным описанием'),
              'scenes': [(r'^всемирный$', S(WB, 'premier internship program', '🌍 WBG Pioneers — стажировка Всемирного банка')),
                         (r'^каждый$', S(WB, 'undergraduate and postgraduate students', '🎓 бакалавриат и магистратура, оплачиваемая')),
                         (r'^нужны$', S(WB, 'Communications, Human Resources, Information Technology', '📊 не только экономисты: данные, IT')),
                         (r'^набор$', S(WB, 'Why Apply?', '📅 набор: середина января – середина февраля')),
                         END(WB)]},
})

# 19.12: «4 сайта, где только 100% удалёнка» (QUEUE №4, дубли sites4 18.12) — кодовое слово ВАКАНСИИ (гид NVK, подпись с «4 сайта»).
WWR = 'https://weworkremotely.com/'; ROK = 'https://remoteok.com/'; RMT = 'https://remotive.com/'; WN = 'https://www.workingnomads.com/jobs'
SIT = lambda: [(r'^первый$', S(WWR, 'jobs posted', '🌍 We Work Remotely — старейшая доска удалёнки')),
               (r'^второй$', S(ROK, '$95k - $169k', '💵 Remote OK — фильтр по зарплате и стране')),
               (r'^третий$', S(RMT, 'Get early access to thousands of remote jobs from vetted companies.', '✅ Remotive — вакансии проверяют вручную')),
               (r'^четв', S(WN, '', '🗂 Working Nomads — по профессиям + рассылка')),
               (r'^но$', S(WN, '', '📲 всё в одном Telegram-канале')),
               END(WN)]
SI = lambda lay, hook, title, **k: dict({'speed': 1.15, **k}, lay=lay, title=title, hook=hook, body=dict(take='sit2'),
                                        cta=cta('ВАКАНСИИ', 'пришлю ссылку на канал'), scenes=SIT())
V.update({
    'si_A': SI('pip', dict(take='sith1', **{'from': 'Ищешь удалёнку', 'to': 'реально ищут.'}), 'Ищешь удалёнку на hh?\\NВот где её реально ищут'),
    'si_B': SI('split', dict(take='sith1', **{'from': 'Четыре сайта,', 'to': 'удалёнка.'}), '4 сайта,\\Nгде только 100% удалёнка'),
    'si_C': SI('alt', dict(take='sith1', **{'from': 'Сохрани,', 'to': 'удалённой работой.'}), 'Сохрани:\\N4 сайта с удалёнкой', speed=1.2),
})

# 19.12: C-варианты стажировок в формате хита Outreachy F (85,7K): хук лицом на весь экран, дальше сверху свои карточки
# (крупно эмодзи + главное, без записи сайта), снизу лицо; ×1.15. Хуки — из дублей A.
C = lambda base, n, **k: {**V[base], 'lay': 'split', 'cards': True, 'speed': 1.15, 'tag': f'Стажировки №{n}', **k}
V.update({
    'st1_C': C('st1_A', 1), 'st3_C': C('st3_A', 3), 'st4_C': C('st4_A', 4), 'st5_C': C('st5_A', 5),
    'st6_C': C('st6_B', 6, hook=V['st6_A']['hook'], title=V['st6_A']['title']), 'st7_C': C('st7_A', 7), 'st8_C': C('st8_A', 8),
    'st9_C': C('st9_A', 9), 'st10_C': C('st10_A', 10),
})

# 19.12: «4 сайта» в формате хита Outreachy F (85,7K) — хук лицом, дальше сверху карточки, снизу лицо
V['si_D'] = {**V['si_B'], 'cards': True, 'tag': '4 сайта с удалёнкой', 'speed': 1.15,
             'hook': V['si_A']['hook'], 'title': V['si_A']['title']}
