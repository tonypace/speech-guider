/** Keep listener and microphone ownership local to a recorder instance. */
export function listen(owner, target, type, handler, options) {
    target.addEventListener(type, handler, options);
    owner.eventListeners.push([target, type, handler, options]);
}

export function hasLiveAudioTrack(stream) {
    if (!stream) return false;
    if (stream.active === false) return false;
    const tracks = typeof stream.getAudioTracks === 'function'
        ? stream.getAudioTracks()
        : (typeof stream.getTracks === 'function' ? stream.getTracks() : []);
    if (!tracks.length) {
        const allTracks = typeof stream.getTracks === 'function' ? stream.getTracks() : [];
        if (!allTracks.length) return stream.active !== false;
        return allTracks.some((track) => track && track.readyState !== 'ended');
    }
    return tracks.some((track) => track && track.readyState !== 'ended');
}

export function watchStreamTracks(stream, onEnded) {
    if (!stream || typeof stream.getTracks !== 'function') return () => {};
    const tracks = stream.getTracks();
    const cleanups = [];
    for (const track of tracks) {
        if (!track) continue;
        const handler = () => onEnded(track);
        if (typeof track.addEventListener === 'function') {
            track.addEventListener('ended', handler);
            cleanups.push(() => track.removeEventListener('ended', handler));
        } else {
            const prev = track.onended;
            track.onended = handler;
            cleanups.push(() => {
                if (track.onended === handler) track.onended = prev ?? null;
            });
        }
    }
    return () => {
        for (const fn of cleanups) fn();
    };
}

export function releaseCapture(owner) {
    owner._unwatchTracks?.();
    owner._unwatchTracks = null;
    owner.stream?.getTracks().forEach((track) => track.stop());
    owner.stream = null;
    owner.visualizerSource?.disconnect();
    owner.visualizerSource = null;
    const context = owner.audioContext;
    owner.audioContext = null;
    if (context && context.state !== 'closed') {
        Promise.resolve(context.close()).catch((error) => console.warn('Audio close failed', error));
    }
}
