import dayjs from 'dayjs'
import type { ConteudoItem, PostAutor } from '../types/community.types'

/** "agora", "há 12min", "há 4h", "há 3d" ou a data completa depois de 7 dias. */
export function formatRelativeShort(iso: string | null | undefined): string {
  if (!iso) return ''

  const date = dayjs(iso)
  if (!date.isValid()) return ''

  const minutes = dayjs().diff(date, 'minute')
  if (minutes < 1) return 'agora'
  if (minutes < 60) return `há ${minutes}min`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `há ${hours}h`

  const days = Math.floor(hours / 24)
  if (days < 7) return `há ${days}d`

  return date.format('DD/MM/YYYY')
}

export function formatFullDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = dayjs(iso)
  return date.isValid() ? date.format('DD/MM/YYYY [às] HH:mm') : ''
}

/** True quando o post foi editado de fato (ignora a diferença de segundos do INSERT). */
export function wasEdited(created: string | null | undefined, updated: string | null | undefined): boolean {
  if (!created || !updated) return false
  return dayjs(updated).diff(dayjs(created), 'second') > 60
}

export function getInitials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  const first = parts[0]?.[0] ?? ''
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : ''
  return (first + last).toUpperCase()
}

export function authorName(autor: PostAutor | null | undefined): string {
  return autor?.nome_exibicao?.trim() || 'Usuário Fimap'
}

export function authorHandle(autor: PostAutor | null | undefined): string {
  const username = autor?.username_social?.trim()
  return username ? `@${username}` : ''
}

export interface PostContentParts {
  text: string
  media: ConteudoItem[]
}

/** Extrai URLs de imagens mesmo quando a API as devolve no conteúdo de texto. */
function extractImagesFromText(value: string): { text: string; images: string[] } {
  const images: string[] = []
  const text = value.replace(/\[[^\]]*\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"')\]]+/gi, (match, markdownUrl: string | undefined) => {
    const candidate = (markdownUrl ?? match).replace(/[.,!?]+$/, '')
    try {
      const url = new URL(candidate)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return match

      // Serviços de imagem podem omitir a extensão (ex.: images.unsplash.com).
      const isImage = /\.(?:avif|gif|jpe?g|png|webp|svg|bmp)$/i.test(url.pathname)
        || /(^|\.)images\.unsplash\.com$/i.test(url.hostname)
      if (isImage) {
        images.push(url.href)
        return ''
      }
    } catch {
      // Mantém URLs que não puderam ser interpretadas como links de imagem.
    }

    return match
  }).replace(/[ \t]+\n+/g, '\n').trim()

  return { text, images }
}

/** Separa o array `conteudo` em texto corrido e mídias (fotos/vídeos), mantendo a ordem. */
export function splitContent(conteudo: ConteudoItem[]): PostContentParts {
  const textItems: string[] = []
  const media: ConteudoItem[] = []

  for (const item of conteudo) {
    if (item.tipo === 'texto') {
      const extracted = extractImagesFromText(item.valor)
      if (extracted.text) textItems.push(extracted.text)
      media.push(...extracted.images.map((url) => ({ tipo: 'foto' as const, valor: url })))
    } else {
      media.push(item)
    }
  }

  const text = textItems.join('\n\n')

  return { text, media }
}
