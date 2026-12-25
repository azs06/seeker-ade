/** Seeker ADE product name and home greetings. */

/** Namespace owned by the Seeker brand plugin. */
export const NS = 'ui-brand-seeker'

/** English dictionary, the key-set source of truth. */
export const en = {
  'brand.name': 'Seeker ADE',
  'greeting.morning': 'Good morning, what are we building?',
  'greeting.afternoon': 'Good afternoon, what are we building?',
  'greeting.evening': 'Good evening, what are we building?',
  'greeting.night': 'What are we building tonight?',
  'greeting.next': 'What should we work on next?',
  'greeting.dive': 'Where do we dive in?',
  'greeting.seek': 'What are you looking for?',
} satisfies Record<string, string>

/** Brand dictionary keys. */
export type BrandKey = keyof typeof en

/** Simplified Chinese dictionary. */
export const zh = {
  'brand.name': 'Seeker ADE',
  'greeting.morning': '早上好，想做点什么？',
  'greeting.afternoon': '下午好，想做点什么？',
  'greeting.evening': '晚上好，想做点什么？',
  'greeting.night': '今晚想做点什么？',
  'greeting.next': '接下来做什么？',
  'greeting.dive': '从哪里开始？',
  'greeting.seek': '想找什么？',
} satisfies Record<BrandKey, string>

/** Japanese dictionary. */
export const ja = {
  'brand.name': 'Seeker ADE',
  'greeting.morning': 'おはようございます。何を作りますか？',
  'greeting.afternoon': 'こんにちは。何を作りますか？',
  'greeting.evening': 'こんばんは。何を作りますか？',
  'greeting.night': '今夜は何を作りますか？',
  'greeting.next': '次は何に取り組みますか？',
  'greeting.dive': 'どこから始めますか？',
  'greeting.seek': '何を探していますか？',
} satisfies Record<BrandKey, string>

/** Spanish dictionary. */
export const es = {
  'brand.name': 'Seeker ADE',
  'greeting.morning': 'Buenos días, ¿qué construimos?',
  'greeting.afternoon': 'Buenas tardes, ¿qué construimos?',
  'greeting.evening': 'Buenas noches, ¿qué construimos?',
  'greeting.night': '¿Qué construimos esta noche?',
  'greeting.next': '¿Qué hacemos ahora?',
  'greeting.dive': '¿Por dónde empezamos?',
  'greeting.seek': '¿Qué estás buscando?',
} satisfies Record<BrandKey, string>

/** French dictionary. */
export const fr = {
  'brand.name': 'Seeker ADE',
  'greeting.morning': 'Bonjour, que construisons-nous\u00A0?',
  'greeting.afternoon': 'Bon après-midi, que construisons-nous\u00A0?',
  'greeting.evening': 'Bonsoir, que construisons-nous\u00A0?',
  'greeting.night': 'Que construisons-nous cette nuit\u00A0?',
  'greeting.next': 'Quelle est la suite\u00A0?',
  'greeting.dive': 'Par où commencer\u00A0?',
  'greeting.seek': 'Que cherchez-vous\u00A0?',
} satisfies Record<BrandKey, string>

/** German dictionary. */
export const de = {
  'brand.name': 'Seeker ADE',
  'greeting.morning': 'Guten Morgen, was bauen wir?',
  'greeting.afternoon': 'Guten Tag, was bauen wir?',
  'greeting.evening': 'Guten Abend, was bauen wir?',
  'greeting.night': 'Was bauen wir heute Nacht?',
  'greeting.next': 'Was steht als Nächstes an?',
  'greeting.dive': 'Wo fangen wir an?',
  'greeting.seek': 'Wonach suchen Sie?',
} satisfies Record<BrandKey, string>

/** Russian dictionary. */
export const ru = {
  'brand.name': 'Seeker ADE',
  'greeting.morning': 'Доброе утро, что создаём?',
  'greeting.afternoon': 'Добрый день, что создаём?',
  'greeting.evening': 'Добрый вечер, что создаём?',
  'greeting.night': 'Что создаём этой ночью?',
  'greeting.next': 'Что делаем дальше?',
  'greeting.dive': 'С чего начнём?',
  'greeting.seek': 'Что вы ищете?',
} satisfies Record<BrandKey, string>

/** Portuguese dictionary. */
export const pt = {
  'brand.name': 'Seeker ADE',
  'greeting.morning': 'Bom dia, o que vamos criar?',
  'greeting.afternoon': 'Boa tarde, o que vamos criar?',
  'greeting.evening': 'Boa noite, o que vamos criar?',
  'greeting.night': 'O que vamos criar esta noite?',
  'greeting.next': 'O que fazemos a seguir?',
  'greeting.dive': 'Por onde começamos?',
  'greeting.seek': 'O que você procura?',
} satisfies Record<BrandKey, string>
