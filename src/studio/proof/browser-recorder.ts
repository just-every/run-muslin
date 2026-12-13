export const recorderScript = String.raw`
  function recorder(section, selectOriginal, markRecording) {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return () => {};
    const mode = options([["video", "Video with sound"], ["audio", "Audio only"]]);
    const area = node("div", "", "section");
    const live = node("video");
    live.autoplay = true;
    live.playsInline = true;
    live.muted = true;
    live.setAttribute("aria-label", "Live camera preview");
    live.hidden = true;
    const actions = node("div", "", "actions");
    const limit = 16 * 1024 * 1024;
    let stream, recording, timer, startedAt;
    const stop = () => {
      clearTimeout(timer);
      const pending = recording?.state === "recording";
      if (pending) recording.stop();
      stream?.getTracks().forEach(track => track.stop());
      live.srcObject = null;
      live.hidden = true;
      finish.hidden = true;
      if (!pending) {
        start.disabled = false;
        mode.disabled = false;
      }
    };
    const start = button("Start recording", async () => {
      start.disabled = true;
      mode.disabled = true;
      markRecording(true);
      say("");
      try {
        const video = mode.value === "video";
        const types = video ? ["video/webm", "video/mp4"] : ["audio/webm", "audio/mp4"];
        const mimeType = types.find(type => MediaRecorder.isTypeSupported(type));
        if (!mimeType) throw new Error("This browser can upload a file. It cannot record in a supported format.");
        stream = await navigator.mediaDevices.getUserMedia(video ? { video: { width: 960 }, audio: true } : { audio: true });
        if (!section.isConnected) { stop(); return; }
        recording = new MediaRecorder(stream, { mimeType });
        startedAt = performance.now();
        const parts = [];
        let size = 0;
        let failed = false;
        recording.addEventListener("dataavailable", event => {
          parts.push(event.data);
          size += event.data.size;
          if (size >= limit) stop();
        });
        recording.addEventListener("error", () => { failed = true; stop(); say("Recording stopped. Try again or upload a file."); });
        recording.addEventListener("stop", () => {
          start.disabled = false;
          mode.disabled = false;
          markRecording(false);
          if (!section.isConnected || failed) return;
          if (!size || size > limit) {
            say("That recording could not be used. Record a shorter take or upload a file under 16 MiB.");
            return;
          }
          const type = (parts.find(part => part.size)?.type || mimeType).split(";")[0];
          const filename = "recording." + (type.endsWith("mp4") ? "mp4" : "webm");
          selectOriginal(new File(parts, filename, { type }), Math.max(1, Math.round(performance.now() - startedAt)));
          say("Preview this take before you send it.");
        }, { once: true });
        recording.start(500);
        timer = setTimeout(stop, 120_000);
        finish.hidden = false;
        if (video) { live.hidden = false; live.srcObject = stream; }
        say("Recording is on. Stop to preview your take.");
      } catch (error) {
        stop();
        markRecording(false);
        tell(error);
      }
    });
    const finish = button("Stop recording", stop, true);
    finish.hidden = true;
    actions.append(start, finish);
    area.append(label("Record in your browser", mode), actions, live);
    section.append(area);
    return stop;
  }
`
