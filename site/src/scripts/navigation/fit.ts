// 画面より背の高い中身は、縦に流さず縮めて収める。流すと、画面を下っている感じに戻ってしまう。
// transform: scale でなく zoom を使うのは、scale では箱の高さが変わらず、上下の真ん中に寄せられないため。
// 縮めすぎると読めないので MIN_ZOOM で止め、それでも入らない分は CSS (.extra) で減らしておく。
const MIN_ZOOM = 0.72

export const fitSlides = (sections: readonly HTMLElement[]): void => {
  for (const section of sections) {
    const inner = section.querySelector<HTMLElement>(".slide-inner")
    if (inner === null) continue
    inner.style.zoom = "1"
    const style = getComputedStyle(section)
    const room = section.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom)
    const needed = inner.getBoundingClientRect().height
    const zoom = needed <= room || needed === 0 ? 1 : Math.max(MIN_ZOOM, room / needed)
    inner.style.zoom = zoom === 1 ? "" : zoom.toFixed(3)
  }
}
