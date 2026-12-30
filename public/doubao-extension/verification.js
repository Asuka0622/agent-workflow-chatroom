// Inspect the surrounding page only. Never interact with the challenge or read its frame.
function relayVisible(el) {
  if (!el || el.closest('[hidden],[aria-hidden=true],.ds-markdown,[data-testid=message_content],textarea,[contenteditable=true]')) return false
  const rect=el.getBoundingClientRect()
  return rect.width>0 && rect.height>0 && getComputedStyle(el).visibility!=='hidden'
}
function relayVerification() {
  const frames='iframe[src*="captcha" i],iframe[src*="rmc.bytedance.com"],iframe[title*="验证"],iframe[title*="challenge" i],iframe[id*="captcha" i],#tcaptcha_transform_dy,#captcha_container,#captcha_container_v2'
  if ([...document.querySelectorAll(frames)].some(relayVisible)) return true
  return [...document.querySelectorAll('[role=dialog],dialog,[aria-modal=true],[class*=captcha i],[id*=captcha i],h1,h2,h3,div,span,p')].some(el=>{
    if(el.childElementCount>0) return false
    return /^(请完成真人验证后继续|请完成人机验证|请将元素拖拽至合适的位置|请完成安全验证|Verify you are human|Please complete the security check)[。！.!]?$/i.test(el.textContent.trim()) &&
      !el.closest('.ds-message,[data-testid=send_message],[data-testid=receive_message]') && relayVisible(el)
  })
}
function relaySendFailed() {
  return [...document.querySelectorAll('div,span,p,[role=alert]')].some(el=>
    !el.childElementCount && /^(消息未能发送，请稍后重试|消息发送失败，请重试|Failed to send message[.,]? Please try again)[。！.!]?$/i.test(el.textContent.trim()) &&
    !el.closest('.ds-message,[data-testid=send_message],[data-testid=receive_message]') && relayVisible(el))
}
