const RESERVE_TIMEOUT_MS = 5000;
const MAX_SSE_ERRORS = 3;
const MAX_SSE_IDLE_MS = 180000;

/** Reserve progress before upload; HTTP analysis remains usable without SSE. */
export async function openAnalysisProgress(onProgress) {
    if (typeof EventSource !== 'function') return null;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const reserveTimer = controller
        ? setTimeout(() => controller.abort(), RESERVE_TIMEOUT_MS)
        : null;
    try {
        const fetchOptions = controller ? { method: 'POST', signal: controller.signal } : { method: 'POST' };
        const response = await fetch('/api/analysis-jobs', fetchOptions);
        if (!response.ok) return null;
        const reservation = await response.json();
        if (!reservation.job_id) return null;
        const source = new EventSource(`/api/progress/${encodeURIComponent(reservation.job_id)}`);
        let closed = false;
        let errorCount = 0;
        let idleTimer = null;
        const closeSource = () => {
            if (closed) return;
            closed = true;
            if (idleTimer !== null) {
                clearTimeout(idleTimer);
                idleTimer = null;
            }
            source.close();
        };
        const resetIdleTimer = () => {
            if (closed) return;
            if (idleTimer !== null) clearTimeout(idleTimer);
            idleTimer = setTimeout(closeSource, MAX_SSE_IDLE_MS);
        };
        const update = (event) => {
            errorCount = 0;
            resetIdleTimer();
            try {
                onProgress(JSON.parse(event.data));
            } catch (error) {
                console.warn('Invalid progress event', error);
            }
        };
        source.addEventListener('progress', update);
        source.addEventListener('heartbeat', () => {
            errorCount = 0;
            resetIdleTimer();
        });
        for (const terminal of ['complete', 'failed', 'cancelled']) {
            source.addEventListener(terminal, (event) => {
                update(event);
                closeSource();
            });
        }
        source.addEventListener('expired', closeSource);
        source.addEventListener('error', () => {
            errorCount += 1;
            const closedState = typeof EventSource.CLOSED === 'number' ? EventSource.CLOSED : 2;
            if (source.readyState === closedState || errorCount >= MAX_SSE_ERRORS) {
                closeSource();
            }
        });
        resetIdleTimer();
        return { jobId: reservation.job_id, close: closeSource };
    } catch (error) {
        console.warn('Progress unavailable', error);
        return null;
    } finally {
        if (reserveTimer !== null) clearTimeout(reserveTimer);
    }
}
