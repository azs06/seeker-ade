/** Copy the picker adds to the shared model selector's `model` dictionary. */

/** Namespace owned by the picker. */
export const NS = 'ui-model-picker-seeker'

/** English dictionary, the key-set source of truth. */
export const en = {
  'agents': 'Agents',
  'favorites': 'Favorites',
  'favorites.empty': 'Star a model to keep it here.',
  'favorite.add': 'Add {model} to favorites',
  'favorite.remove': 'Remove {model} from favorites',
  'models.more': 'Show more',
  'reasoning': 'Reasoning',
  'ultracode.description': 'Works in multi-agent workflows by default. Uses more tokens.',
} satisfies Record<string, string>

/** Picker dictionary keys. */
export type PickerKey = keyof typeof en

/** Simplified Chinese dictionary. */
export const zh = {
  'agents': '智能体',
  'favorites': '收藏',
  'favorites.empty': '收藏的模型会显示在这里。',
  'favorite.add': '收藏 {model}',
  'favorite.remove': '取消收藏 {model}',
  'models.more': '显示更多',
  'reasoning': '推理等级',
  'ultracode.description': '默认以多智能体工作流处理任务，会消耗更多 token。',
} satisfies Record<PickerKey, string>

/** Japanese dictionary. */
export const ja = {
  'agents': 'エージェント',
  'favorites': 'お気に入り',
  'favorites.empty': 'お気に入りに追加したモデルがここに表示されます。',
  'favorite.add': '{model} をお気に入りに追加',
  'favorite.remove': '{model} をお気に入りから削除',
  'models.more': 'さらに表示',
  'reasoning': '推論強度',
  'ultracode.description': '通常の作業を複数エージェントのワークフローで進めます。トークンの使用量が増えます。',
} satisfies Record<PickerKey, string>

/** Spanish dictionary. */
export const es = {
  'agents': 'Agentes',
  'favorites': 'Favoritos',
  'favorites.empty': 'Marca un modelo con una estrella para verlo aquí.',
  'favorite.add': 'Añadir {model} a favoritos',
  'favorite.remove': 'Quitar {model} de favoritos',
  'models.more': 'Mostrar más',
  'reasoning': 'Razonamiento',
  'ultracode.description': 'Trabaja por defecto con flujos de varios agentes. Consume más tokens.',
} satisfies Record<PickerKey, string>

/** French dictionary. */
export const fr = {
  'agents': 'Agents',
  'favorites': 'Favoris',
  'favorites.empty': 'Ajoutez une étoile à un modèle pour le retrouver ici.',
  'favorite.add': 'Ajouter {model} aux favoris',
  'favorite.remove': 'Retirer {model} des favoris',
  'models.more': 'Afficher plus',
  'reasoning': 'Raisonnement',
  'ultracode.description': 'Travaille par défaut avec des workflows à plusieurs agents. Utilise plus de tokens.',
} satisfies Record<PickerKey, string>

/** German dictionary. */
export const de = {
  'agents': 'Agenten',
  'favorites': 'Favoriten',
  'favorites.empty': 'Mit einem Stern markierte Modelle erscheinen hier.',
  'favorite.add': '{model} zu Favoriten hinzufügen',
  'favorite.remove': '{model} aus Favoriten entfernen',
  'models.more': 'Mehr anzeigen',
  'reasoning': 'Denkaufwand',
  'ultracode.description': 'Arbeitet standardmäßig mit Workflows aus mehreren Agenten. Verbraucht mehr Tokens.',
} satisfies Record<PickerKey, string>

/** Russian dictionary. */
export const ru = {
  'agents': 'Агенты',
  'favorites': 'Избранное',
  'favorites.empty': 'Отмеченные звездой модели появятся здесь.',
  'favorite.add': 'Добавить {model} в избранное',
  'favorite.remove': 'Удалить {model} из избранного',
  'models.more': 'Показать ещё',
  'reasoning': 'Рассуждение',
  'ultracode.description': 'По умолчанию работает через сценарии с несколькими агентами. Расходует больше токенов.',
} satisfies Record<PickerKey, string>

/** Portuguese dictionary. */
export const pt = {
  'agents': 'Agentes',
  'favorites': 'Favoritos',
  'favorites.empty': 'Marque um modelo com estrela para vê-lo aqui.',
  'favorite.add': 'Adicionar {model} aos favoritos',
  'favorite.remove': 'Remover {model} dos favoritos',
  'models.more': 'Mostrar mais',
  'reasoning': 'Raciocínio',
  'ultracode.description': 'Trabalha por padrão com fluxos de vários agentes. Usa mais tokens.',
} satisfies Record<PickerKey, string>
