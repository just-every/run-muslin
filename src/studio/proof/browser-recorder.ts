import { MAX_ASSET_BYTES } from "../library/input.ts"

// The studio can publish no more than this, so the page takes no more. At these rates two minutes stay below it.
export const recorderScript = String.raw`
  const limit = ${MAX_ASSET_BYTES}, longest = 120, megabytes = size => Math.ceil(size / 104857.6) / 10 + " MB";
  const rates = { videoBitsPerSecond: 430_000, audioBitsPerSecond: 64_000 };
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
    const left = node("p");
    left.hidden = true;
    let stream, recording, clock, startedAt;
    const stop = () => {
      clearInterval(clock);
      const pending = recording?.state === "recording";
      if (pending) recording.stop();
      stream?.getTracks().forEach(track => track.stop());
      live.srcObject = null;
      live.hidden = true;
      left.hidden = true;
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
      beside(start);
      say("");
      try {
        const video = mode.value === "video";
        const types = video ? ["video/webm", "video/mp4"] : ["audio/webm", "audio/mp4"];
        const mimeType = types.find(type => MediaRecorder.isTypeSupported(type));
        if (!mimeType) throw new Error("This browser can upload a file. It cannot record in a supported format.");
        stream = await navigator.mediaDevices.getUserMedia(video ? { video: { width: 640, frameRate: 24 }, audio: true } : { audio: true });
        if (!section.isConnected) { stop(); return; }
        recording = new MediaRecorder(stream, { mimeType, ...rates });
        startedAt = performance.now();
        const parts = [];
        let size = 0;
        let failed = false, ended = false;
        const tick = () => {
          const seconds = Math.max(0, longest - Math.floor((performance.now() - startedAt) / 1000));
          left.textContent = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") + " left. " + megabytes(size) + " of " + megabytes(limit) + " used.";
          if (!seconds) { ended = true; stop(); }
        };
        recording.addEventListener("dataavailable", event => {
          parts.push(event.data);
          size += event.data.size;
          // What the recorder still holds comes after it stops.
          if (size >= limit - 300_000 && recording.state === "recording") { ended = true; stop(); }
        });
        recording.addEventListener("error", () => { failed = true; stop(); beside(start); say("Recording stopped. Try again or upload a file."); });
        recording.addEventListener("stop", () => {
          start.disabled = false;
          mode.disabled = false;
          markRecording(false);
          if (!section.isConnected || failed) return;
          beside(start);
          if (!size || size > limit) {
            say("That recording could not be used. Record a shorter take or upload a file of up to " + megabytes(limit) + ".");
            return;
          }
          const type = (parts.find(part => part.size)?.type || mimeType).split(";")[0];
          const filename = "recording." + (type.endsWith("mp4") ? "mp4" : "webm");
          selectOriginal(new File(parts, filename, { type }), Math.max(1, Math.round(performance.now() - startedAt)));
          say((ended ? "The recording reached its limit and stopped. " : "") + "Preview this take before you send it.");
        }, { once: true });
        recording.start(500);
        clock = setInterval(tick, 500);
        tick();
        left.hidden = false;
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
    area.append(label("Record in your browser", mode),
      node("p", "You can record up to " + longest / 60 + " minutes, " + megabytes(limit) + " at most. It then stops by itself. Nothing is sent before you press Send my contribution.", "detail"),
      actions, left, live);
    section.append(area);
    return stop;
  }
`
