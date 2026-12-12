// Checks on macOS that slip and chat take the keyboard from the app in front and corner never does.
// osascript -l JavaScript macos-probe.js BINARY SHOTS_DIR: run from window/; the process running it needs
// Accessibility (to post keys) and Screen Recording (for the screenshots). Exits 1 when a check fails.
ObjC.import('Cocoa')
ObjC.import('CoreGraphics')
ObjC.import('ApplicationServices')

const shell = Application.currentApplication()
shell.includeStandardAdditions = true
const args = $.NSProcessInfo.processInfo.arguments.js.map((a) => a.js)
const [binary, shots] = args.slice(-2)
const ESCAPE = 53
const RETURN = 36

function key(code, command) {
  for (const down of [true, false]) {
    const event = $.CGEventCreateKeyboardEvent($(), code, down)
    if (command) $.CGEventSetFlags(event, $.kCGEventFlagMaskCommand)
    $.CGEventPost($.kCGHIDEventTap, event)
  }
}

function onScreen(pid) {
  const windows = ObjC.deepUnwrap(
    ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, $.kCGNullWindowID)),
  )
  return windows.some((w) => w.kCGWindowOwnerPID === pid && w.kCGWindowAlpha > 0)
}

// Asked of a new process each time: this one's NSWorkspace answer goes stale, its run loop never runs.
const front = () =>
  shell.doShellScript(
    `osascript -l JavaScript -e 'ObjC.import("Cocoa"); $.NSWorkspace.sharedWorkspace.frontmostApplication.localizedName.js'`,
  )

// Opens LAYOUT with Calculator in front, presses KEYS ([ms after the window shows, key code, command]),
// and returns what the window printed (`early`: before the last key), when, and which app had the
// keyboard at the last key and after.
// Not `run`: osascript calls a function of that name once the script ends.
function trial(layout, keys, wait) {
  shell.doShellScript('open -a Calculator')
  delay(2)
  // Started by a shell, as the daemon starts it: macOS let only the first window an NSTask of this
  // script started take the keyboard, and every one a shell started.
  const out = `${shots}/${layout}.txt`
  const pid = Number(shell.doShellScript(`'${binary}' < requests/${layout}.json > ${out} 2>/dev/null & echo $!`))
  const answer = () => shell.doShellScript(`cat ${out}`).trim()
  const started = Date.now()
  while (!onScreen(pid) && Date.now() - started < 10000) delay(0.01)
  const shown = Date.now()
  const pressed = []
  let early = null
  let atKey = null
  keys.forEach(([ms, code, command], i) => {
    const last = i === keys.length - 1
    if (last) {
      // The window as it shows, before the last key answers it.
      try {
        shell.doShellScript(`screencapture -x ${shots}/${layout}.png`)
      } catch (error) {
        console.log(`no screenshot of ${layout}: ${error}`)
      }
    }
    const left = ms - (Date.now() - shown)
    if (left > 0) delay(left / 1000)
    if (last) {
      early = answer() || null
      atKey = front()
    }
    pressed.push(Date.now() - shown)
    key(code, command)
  })
  while (!answer() && Date.now() - shown < wait) delay(0.02)
  const text = answer()
  const answered = text ? Date.now() - shown : null
  shell.doShellScript(`kill ${pid} 2>/dev/null; true`)
  delay(0.5)
  return { layout, answer: text || null, early, answered, pressed, shownAfter: shown - started, atKey, after: front() }
}

const checks = []
function check(name, ok, detail) {
  checks.push(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${JSON.stringify(detail)}`)
  return ok
}

let passed = check('Accessibility granted (to post keys)', $.AXIsProcessTrusted(), {})
const slip = trial('slip', [[1000, ESCAPE, false]], 3000)
passed &= check('slip: takes the keyboard from Calculator', slip.atKey !== 'Calculator', slip)
passed &= check('slip: Escape denies', slip.answer === 'deny', slip)
passed &= check('slip: the keyboard goes back to Calculator', slip.after === 'Calculator', slip)
// A Cmd+Enter as the window shows and one 150 ms later, meant for Calculator, approve nothing, however
// slow the window was to show; the one after a second approves.
const chat = trial('chat', [[0, RETURN, true], [150, RETURN, true], [1200, RETURN, true]], 3500)
passed &= check('chat: Cmd+Enter in its first moment approves nothing', chat.early === null, chat)
passed &= check('chat: takes the keyboard from Calculator', chat.atKey !== 'Calculator', chat)
passed &= check('chat: a later Cmd+Enter approves', chat.answer === 'approve', chat)
const corner = trial('corner', [[1000, ESCAPE, false]], 3000)
passed &= check('corner: leaves the keyboard to Calculator', corner.answer === null && corner.atKey === 'Calculator', corner)
console.log(checks.join('\n'))
if (!passed) throw new Error('a check failed')
