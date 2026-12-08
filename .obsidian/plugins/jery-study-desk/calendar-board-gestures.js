// Chromium can deliver Shift + mouse wheel as either horizontal or vertical.
// Only translate the second form; the board and its columns scroll natively otherwise.
function attach(feed,{signal}={}){
  feed.addEventListener("wheel",event=>{
    if(!feed.classList.contains("wc-list-board")||!event.cancelable||event.defaultPrevented)return;
    if(!event.shiftKey||event.metaKey||event.ctrlKey||event.altKey||event.deltaX||!event.deltaY)return;
    if(event.target.isContentEditable||event.target.closest?.('input,textarea,select,[popover],[role="dialog"],[role="menu"]'))return;
    if(feed.scrollWidth<=feed.clientWidth)return;
    let unit=1;
    if(event.deltaMode===1){
      const style=feed.ownerDocument.defaultView.getComputedStyle(feed);
      unit=Number.parseFloat(style.lineHeight)||Number.parseFloat(style.fontSize)||16;
    }else if(event.deltaMode===2)unit=feed.clientWidth;
    const previous=feed.scrollLeft;
    feed.scrollLeft=previous+event.deltaY*unit;
    if(feed.scrollLeft!==previous)event.preventDefault();
  },{passive:false,signal});
}

module.exports={attach};
