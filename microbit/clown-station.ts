// ============================================================
// Jack-in-the-Box station (SENDER micro:bit, inside the box)
// HW-040 rotary encoder -> this micro:bit -> radio group 77
//   -> gateway micro:bit -> laptop -> Ably -> phone
//
// Sends (each twice):  clown:WIND   clown:PAUSE   clown:POP
// Listens for:         clown:PLACED clown:LEFT
//
// Screen:  sleeping face = no phone
//          happy face    = phone in place, ready
//          spinning dot  = crank is turning (round running)
//          surprised     = reveal (random 7-10 s)
//
// Paste into makecode.microbit.org -> New Project -> JavaScript.
// ============================================================

// ---------- settings you may change ----------
const CLK_PIN = DigitalPin.P1        // HW-040 CLK
const DT_PIN = DigitalPin.P2         // HW-040 DT
const TARGET_MIN_MS = 4000           // shortest hidden winding time
const TARGET_MAX_MS = 8000           // longest hidden winding time
const IDLE_GAP_MS = 700              // no detent for this long = visitor stopped
const REVEAL_MIN_MS = 7000           // lid open + reset time: shortest
const REVEAL_MAX_MS = 10000          // lid open + reset time: longest (random each time)
const RADIO_GROUP = 77
const STATION = "clown"
const REPEAT_GAP_MS = 40             // gap between the two copies of a message

// ---------- encoder decoding (full-step state machine) ----------
// Counts a detent only after a complete, valid 4-step sequence.
// Contact bounce and half-turns return to START without counting.
const R_START = 0
const DIR_CW = 16
const DIR_CCW = 32
// rows = state (0..6), columns = pin state (DT<<1 | CLK)
const TABLE: number[] = [
    0, 2, 4, 0,           // START
    3, 0, 1, 0 | DIR_CW,  // CW_FINAL
    3, 2, 0, 0,           // CW_BEGIN
    3, 2, 1, 0,           // CW_NEXT
    6, 0, 4, 0,           // CCW_BEGIN
    6, 5, 0, 0 | DIR_CCW, // CCW_FINAL
    6, 5, 4, 0            // CCW_NEXT
]
let encState = R_START

// ---------- station state ----------
let claimed = false        // a phone is in place
let roundActive = false
let accumulatedMs = 0
let targetMs = 0
let lastDetentAt = 0
let winding = false
let revealing = false
let revealEndsAt = 0

// ---------- outgoing radio queue (each message sent twice) ----------
let outbox: string[] = []
function queueEvent(command: string) {
    outbox.push(STATION + ":" + command)
}

function clearRound() {
    roundActive = false
    accumulatedMs = 0
    targetMs = 0
    winding = false
}

function onDetent(now: number) {
    if (!claimed || revealing) return

    if (!roundActive) {
        // first valid detent after claim / after a reveal starts a new round
        roundActive = true
        accumulatedMs = 0
        targetMs = randint(TARGET_MIN_MS, TARGET_MAX_MS)
        lastDetentAt = now
        winding = true
        queueEvent("WIND")
        return
    }

    const gap = now - lastDetentAt
    lastDetentAt = now
    if (gap <= IDLE_GAP_MS) {
        accumulatedMs += gap        // idle gaps are not counted
    }
    if (!winding) {
        winding = true
        queueEvent("WIND")          // resume
    }
    if (accumulatedMs >= targetMs) {
        queueEvent("POP")           // exactly once per round
        clearRound()
        revealing = true
        revealEndsAt = now + randint(REVEAL_MIN_MS, REVEAL_MAX_MS)
    }
}

// ---------- setup ----------
radio.setGroup(RADIO_GROUP)
radio.setTransmitPower(7)
pins.setPull(CLK_PIN, PinPullMode.PullUp)
pins.setPull(DT_PIN, PinPullMode.PullUp)
basic.showIcon(IconNames.Asleep, 0)

// ---------- radio in ----------
radio.onReceivedString(function (msg: string) {
    msg = msg.trim()
    if (msg == STATION + ":PLACED") {
        if (!claimed) {
            claimed = true
            clearRound()
            revealing = false
        }
    } else if (msg == STATION + ":LEFT") {
        if (claimed) {
            claimed = false
            clearRound()
            revealing = false
        }
    }
})

// ---------- encoder loop (runs all the time) ----------
control.inBackground(function () {
    while (true) {
        const pinState = (pins.digitalReadPin(DT_PIN) << 1) | pins.digitalReadPin(CLK_PIN)
        encState = TABLE[(encState & 15) * 4 + pinState]
        if (encState & (DIR_CW | DIR_CCW)) {
            onDetent(input.runningTime())   // either direction counts
        }
        basic.pause(1)
    }
})

// ---------- radio out loop ----------
control.inBackground(function () {
    while (true) {
        if (outbox.length > 0) {
            const m = outbox.removeAt(0)
            radio.sendString(m)
            basic.pause(REPEAT_GAP_MS)
            radio.sendString(m)
        }
        basic.pause(5)
    }
})

// ---------- timing + screen ----------
let shown = -1
let spin = 0
basic.forever(function () {
    const now = input.runningTime()

    if (winding && now - lastDetentAt > IDLE_GAP_MS) {
        winding = false
        queueEvent("PAUSE")
    }
    if (revealing && now >= revealEndsAt) {
        revealing = false
    }

    let want = 0
    if (!claimed) want = 0
    else if (revealing) want = 3
    else if (winding) want = 2
    else want = 1

    if (want == 2) {
        basic.clearScreen()
        const xs = [1, 2, 3, 3, 3, 2, 1, 1]
        const ys = [1, 1, 1, 2, 3, 3, 3, 2]
        led.plot(xs[spin % 8], ys[spin % 8])
        spin++
        shown = 2
        basic.pause(80)
        return
    }
    if (want != shown) {
        if (want == 0) basic.showIcon(IconNames.Asleep, 0)
        else if (want == 1) basic.showIcon(IconNames.Happy, 0)
        else if (want == 3) basic.showIcon(IconNames.Surprised, 0)
        shown = want
    }
    basic.pause(20)
})
