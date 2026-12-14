/** One paragraph, point or lettered point of an article, as the Act writes it, with its number or letter. */
export interface ZierdedText {
  readonly kind: 'paragraph' | 'point' | 'subpoint';
  readonly text: string;
}

/** An article of ZIERDED (Uradni list RS, št. 85/25), word for word. */
export interface ZierdedArticle {
  readonly number: number;
  /** The article's title, without its brackets, such as »obveznost izmenjave e-računov«. */
  readonly title: string;
  /** The chapter it is in, such as »3. IZMENJAVA E-RAČUNOV IN E-DOKUMENTOV«. */
  readonly chapter: string;
  readonly text: readonly ZierdedText[];
}
