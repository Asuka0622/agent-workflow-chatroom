const form = document.querySelector('form')
const field = form.querySelector('input')
const stopButton = document.querySelector('#stop')
async function run(action) {
  const status = document.querySelector('#status')
  form.querySelector('button').disabled = true
  try {
    const result = await chrome.runtime.sendMessage({action, code: field.value.trim()})
    status.textContent = result.message
    form.hidden = result.connected
    stopButton.hidden = !result.connected
    if (result.connected) field.value = ''
  } catch { status.textContent = '扩展未响应，请重新加载扩展' }
  finally { form.querySelector('button').disabled = false }
}
form.onsubmit = event => { event.preventDefault(); run('pair') }
stopButton.onclick = () => run('disconnect')
run('status')
