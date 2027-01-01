import { icon } from './icons.js';
export function voiceUI({ $, t, toast, session }, plus) {
  const button = $('voice'),
    input = $('voiceDevice'),
    status = $('voiceStatus');
  return {
    hint(message, announce) {
      const hint = $('voiceHint'),
        previous = hint.textContent;
      hint.hidden = !message;
      hint.textContent = t(message);
      if (message && announce && $('panel').hidden) toast(t(message));
      else if (!message && previous && $('toast').textContent === previous) toast('');
    },
    inputs(devices, selected) {
      const options = [new Option(t('System default'), '')];
      for (const d of devices)
        options.push(new Option(d.label || t('Microphone') + ' ' + options.length, d.deviceId));
      if (selected && !devices.some((d) => d.deviceId === selected))
        options.push(new Option(t('Saved microphone'), selected));
      input.replaceChildren(...options);
      input.value = selected;
    },
    selected(id) {
      input.value = id;
    },
    level(value) {
      if (value) button.dataset.level = value;
      else button.removeAttribute('data-level');
    },
    update({
      supported,
      joined,
      unavailable,
      allowed,
      live,
      enabled,
      available,
      pending,
      capturing,
      switching,
      needsGesture,
      reconnecting,
    }) {
      $('voiceDeviceRow').hidden = !supported || !allowed;
      input.disabled = switching || (pending && !capturing);
      const offer = plus.offered();
      const s = session.snapshot();
      const included = !!s?.policy?.voiceIncluded;
      $('voiceBox').hidden = !available && !included && !(offer && session.room());
      button.hidden = !enabled && !offer && !included;
      for (const control of [button, $('voiceMic')]) {
        if (offer) {
          control.setAttribute('aria-haspopup', 'dialog');
          control.removeAttribute('aria-pressed');
        } else control.removeAttribute('aria-haspopup');
      }
      if (offer) {
        button.disabled = false;
        button.dataset.state = 'plus';
        icon(button.querySelector('i'), 'mic');
        const owner = plus.canApply();
        button.title = t(owner ? 'Voice with ONVO Plus' : 'Room voice');
        button.setAttribute('aria-label', button.title);
        $('voiceMic').hidden = false;
        $('voiceMic').textContent = t(owner ? 'Explore Plus' : 'Room voice');
        $('voiceListen').hidden = true;
        status.textContent = t('Voice requires a Plus room');
        status.dataset.live = 'false';
        $('voiceBox').dataset.connected = 'false';
        $('voiceBox').dataset.transport = 'off';
        return;
      }
      if (!enabled && included) {
        const canEnable = available && !s.voice && s.selfId === s.hostId;
        const label = t(!available ? 'Room audio is temporarily unavailable.' :
          canEnable ? 'Enable room voice' : 'Voice is off for this room.');
        button.disabled = false;
        button.dataset.state = 'off';
        icon(button.querySelector('i'), 'muted');
        button.title = label;
        button.setAttribute('aria-label', label);
        button.removeAttribute('aria-pressed');
        $('voiceMic').hidden = !canEnable;
        $('voiceMic').textContent = label;
        $('voiceMic').removeAttribute('aria-pressed');
        $('voiceListen').hidden = true;
        status.textContent = t(!available ? 'Audio offline' : 'Voice is off');
        status.dataset.live = $('voiceBox').dataset.connected = 'false';
        $('voiceBox').dataset.transport = 'off';
        return;
      }

      button.disabled = !allowed || !supported;
      button.dataset.state = live ? 'live' : pending ? 'pending' : joined ? 'listening' : 'off';
      icon(button.querySelector('i'), live ? 'mic' : 'muted');
      button.title = t(
        !supported
          ? 'Voice needs WebRTC'
          : !allowed
            ? 'Listen only'
            : live
              ? 'Mute microphone'
              : pending
                ? 'Cancel microphone'
                : 'Turn on microphone',
      );
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', String(live));
      $('voiceMic').hidden = !allowed || !supported;
      $('voiceMic').setAttribute('aria-pressed', String(live));
      $('voiceMic').textContent = t(live ? 'Mute mic' : pending ? 'Cancel' : 'Turn on mic');
      $('voiceListen').textContent = t(unavailable ? 'Listen' : 'Play audio');
      $('voiceListen').hidden = !supported || (!unavailable && !needsGesture);
      status.dataset.live = String(live);
      icon($('voiceMark').firstElementChild, live ? 'mic' : 'wave');
      status.textContent = t(
        !enabled
          ? 'Voice is off'
          : !supported
            ? 'Voice needs WebRTC'
            : reconnecting
              ? 'Reconnecting…'
              : unavailable
                ? 'Audio offline'
                : !joined
                  ? 'Connecting audio…'
                  : !allowed
                    ? 'Listen only'
                    : live
                      ? 'Mic on'
                      : pending
                        ? capturing
                          ? 'Starting mic…'
                          : 'Allow microphone access'
                        : 'Mic off',
      );
      $('voiceBox').dataset.connected = String(joined);
      $('voiceBox').dataset.transport = joined
        ? 'webrtc'
        : !supported
          ? 'unsupported'
          : unavailable
            ? 'unavailable'
            : 'connecting';
    },
    speakers(info) {
      if ($('panel').hidden || $('roomPane').hidden) return;
      for (const node of $('members').querySelectorAll('[data-speaker]')) {
        const s = info(node.dataset.speaker);
        const text = t(
          !s.connected
            ? ''
            : s.silenced
              ? 'Silenced'
              : s.speaking
                ? 'Speaking'
                : s.mic
                  ? 'Mic on'
                  : 'Listening',
        );
        if (text !== node.textContent) node.textContent = text;
        node.classList.toggle('speaking', s.speaking && !s.silenced);
      }
      for (const node of $('members').querySelectorAll('[data-listener]')) {
        const text = t(info(node.dataset.listener).silenced ? 'Hear player' : 'Silence for me');
        if (text !== node.textContent) node.textContent = text;
      }
    },
  };
}
