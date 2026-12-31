(() => {
    const userMarker = '::dialog-user:';
    const anonymousSuffix = '::dialog-anonymous';
    const dialogDataKeyPattern =
        /^(?:(?:u\d+t\d+|conjugau\d+v\d+|auditivau\d+d\d+|lexicu\d+l\d+|comunu\d+c\d+)(?:LastResult|QuizLockState|DialogAttemptState|TotalSpeedPenalty)|texto(?:\d+|_(?:u\d+t\d+|conjugau\d+v\d+|auditivau\d+d\d+|lexicu\d+l\d+|comunu\d+c\d+)))$/i;
    const storagePrototype = Storage.prototype;
    const patchedMarker = '__dialogUserStorageScopeInstalled';

    if (storagePrototype[patchedMarker]) return;

    const originalGetItem = storagePrototype.getItem;
    const originalSetItem = storagePrototype.setItem;
    const originalRemoveItem = storagePrototype.removeItem;
    const originalKey = storagePrototype.key;

    const normalizeName = (value) => String(value || '')
        .trim()
        .toLocaleLowerCase('es')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ');

    const getUserSuffix = () => {
        try {
            const firstName = normalizeName(originalGetItem.call(window.localStorage, 'access_first_name'));
            const lastName = normalizeName(originalGetItem.call(window.localStorage, 'access_last_name'));
            if (!firstName || !lastName) return anonymousSuffix;
            return `${userMarker}${encodeURIComponent(firstName)}:${encodeURIComponent(lastName)}`;
        } catch (_) {
            return anonymousSuffix;
        }
    };

    const getUserScopeToken = () => {
        const suffix = getUserSuffix();
        let firstHash = 2166136261;
        let secondHash = 2246822519;
        for (let index = 0; index < suffix.length; index += 1) {
            const character = suffix.charCodeAt(index);
            firstHash = Math.imul(firstHash ^ character, 16777619);
            secondHash = Math.imul(secondHash ^ character, 3266489917);
        }
        return `${(firstHash >>> 0).toString(36)}-${(secondHash >>> 0).toString(36)}`;
    };

    const dialogUrlStatePattern = /^(?:u\d+t\d+|conjugau\d+v\d+|auditivau\d+d\d+|lexicu\d+l\d+|comunu\d+c\d+)-(?:state|cooldown)$/i;
    const originalReplaceState = window.history.replaceState;
    const updateDialogUrlState = (urlValue, shouldTag) => {
        try {
            const url = new URL(urlValue || window.location.href, window.location.href);
            if (url.origin !== window.location.origin) return urlValue;
            const params = new URLSearchParams(url.hash.slice(1));
            let changed = false;
            for (const [key, rawValue] of [...params.entries()]) {
                if (!dialogUrlStatePattern.test(key)) continue;
                let state;
                try {
                    state = JSON.parse(rawValue);
                } catch (_) {
                    params.delete(key);
                    changed = true;
                    continue;
                }
                if (!state || typeof state !== 'object' || Array.isArray(state)) {
                    params.delete(key);
                    changed = true;
                    continue;
                }
                if (shouldTag) {
                    state.dialogUser = getUserScopeToken();
                    params.set(key, JSON.stringify(state));
                    changed = true;
                } else if (state.dialogUser !== getUserScopeToken()) {
                    params.delete(key);
                    changed = true;
                }
            }
            if (!changed) return urlValue;
            url.hash = params.toString();
            return url.href;
        } catch (_) {
            return urlValue;
        }
    };

    const sanitizeCurrentDialogUrlState = () => {
        const nextUrl = updateDialogUrlState(window.location.href, false);
        if (nextUrl !== window.location.href) {
            originalReplaceState.call(window.history, window.history.state, '', nextUrl);
        }
    };
    sanitizeCurrentDialogUrlState();
    window.history.replaceState = function (state, unused, url) {
        const nextUrl = url == null ? url : updateDialogUrlState(url, true);
        return originalReplaceState.call(this, state, unused, nextUrl);
    };
    window.addEventListener('storage', (event) => {
        if (
            event.storageArea === window.localStorage &&
            (event.key === 'access_first_name' || event.key === 'access_last_name')
        ) {
            sanitizeCurrentDialogUrlState();
        }
    });

    const getScopedKey = (storage, key) => {
        const keyString = String(key);
        if (storage !== window.localStorage || !dialogDataKeyPattern.test(keyString)) {
            return keyString;
        }
        if (keyString.includes(userMarker) || keyString.endsWith(anonymousSuffix)) {
            return keyString;
        }
        return `${keyString}${getUserSuffix()}`;
    };

    storagePrototype.getItem = function (key) {
        return originalGetItem.call(this, getScopedKey(this, key));
    };
    storagePrototype.setItem = function (key, value) {
        return originalSetItem.call(this, getScopedKey(this, key), value);
    };
    storagePrototype.removeItem = function (key) {
        return originalRemoveItem.call(this, getScopedKey(this, key));
    };

    Object.defineProperty(storagePrototype, patchedMarker, { value: true });

    window.dialogUserStorage = Object.freeze({
        isActivityKey(key, activityId, suffix) {
            const baseKey = `${activityId}${suffix}`;
            return key === baseKey ||
                key.startsWith(`${baseKey}${userMarker}`) ||
                key === `${baseKey}${anonymousSuffix}`;
        },
        clearCurrentUserData() {
            const storage = window.localStorage;
            const suffix = getUserSuffix();
            let removed = 0;
            for (let index = storage.length - 1; index >= 0; index -= 1) {
                const key = originalKey.call(storage, index);
                if (!key || !key.endsWith(suffix)) continue;
                const baseKey = key.slice(0, -suffix.length);
                if (!dialogDataKeyPattern.test(baseKey)) continue;
                originalRemoveItem.call(storage, key);
                removed += 1;
            }
            return removed;
        }
    });

    // Guard compartido de conexión (sin usar localStorage):
    // bloquea la interacción durante un corte real y se quita solo al reconectar.
    (() => {
        const OVERLAY_ID = 'shared-offline-overlay';
        const STYLE_ID = 'shared-offline-overlay-style';
        let overlayEl = null;

        const ensureOverlay = () => {
            if (overlayEl && overlayEl.isConnected) return overlayEl;
            if (!document.head || !document.body) return null;
            if (!document.getElementById(STYLE_ID)) {
                const style = document.createElement('style');
                style.id = STYLE_ID;
                style.textContent = [
                    `#${OVERLAY_ID}{position:fixed;inset:0;z-index:2147483640;display:none;align-items:center;justify-content:center;padding:18px;background:rgba(15,23,42,0.58);pointer-events:all;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;}`,
                    `#${OVERLAY_ID}.is-active{display:flex;}`,
                    `#${OVERLAY_ID} .so-card{display:flex;flex-direction:column;align-items:center;gap:12px;max-width:340px;width:100%;padding:24px 26px;border-radius:18px;background:#ffffff;color:#0f172a;text-align:center;box-shadow:0 18px 50px rgba(15,23,42,0.32);}`,
                    `#${OVERLAY_ID} .so-spinner{width:40px;height:40px;border-radius:50%;border:4px solid rgba(8,56,215,0.16);border-top-color:#0838d7;border-right-color:#facc15;animation:soSpin .95s linear infinite;}`,
                    `#${OVERLAY_ID} .so-title{font-size:17px;font-weight:700;color:#0838d7;margin:0;}`,
                    `#${OVERLAY_ID} .so-sub{font-size:13px;line-height:1.45;color:#475569;margin:0;}`,
                    `@keyframes soSpin{to{transform:rotate(360deg);}}`,
                    `@media (prefers-reduced-motion:reduce){#${OVERLAY_ID} .so-spinner{animation:none;}}`
                ].join('');
                document.head.appendChild(style);
            }
            const existing = document.getElementById(OVERLAY_ID);
            if (existing) {
                overlayEl = existing;
                return overlayEl;
            }
            const wrap = document.createElement('div');
            wrap.id = OVERLAY_ID;
            wrap.setAttribute('role', 'alertdialog');
            wrap.setAttribute('aria-modal', 'true');
            wrap.setAttribute('aria-live', 'assertive');
            wrap.setAttribute('aria-label', 'Esperando conexión');
            wrap.innerHTML =
                '<div class="so-card">' +
                '<div class="so-spinner" aria-hidden="true"></div>' +
                '<p class="so-title">Esperando conexión…</p>' +
                '<p class="so-sub">Tu progreso está a salvo. En cuanto vuelva internet podrás continuar.</p>' +
                '</div>';
            document.body.appendChild(wrap);
            overlayEl = wrap;
            return overlayEl;
        };

        const activeAudios = new Set();
        const origAudioPlay = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function (...args) {
            if (this instanceof HTMLAudioElement && !activeAudios.has(this)) {
                activeAudios.add(this);
                const untrack = () => activeAudios.delete(this);
                this.addEventListener('ended', untrack, { once: true });
                this.addEventListener('pause', untrack, { once: true });
            }
            return origAudioPlay.apply(this, args);
        };

        const pausePlayingAudio = () => {
            try {
                document.querySelectorAll('audio').forEach((el) => {
                    if (!el.paused && !el.ended) el.pause();
                });
                activeAudios.forEach((el) => {
                    try {
                        if (!el.paused && !el.ended) el.pause();
                    } catch (_) {}
                });
            } catch (_) {}
        };

        const setOfflineOverlay = (isOffline) => {
            const el = ensureOverlay();
            if (!el) return;
            el.classList.toggle('is-active', Boolean(isOffline));
            if (isOffline) pausePlayingAudio();
        };

        const blockKeysWhileOffline = (ev) => {
            if (overlayEl && overlayEl.classList.contains('is-active')) {
                ev.preventDefault();
                ev.stopPropagation();
            }
        };

        const initOfflineGuard = () => {
            window.addEventListener('offline', () => setOfflineOverlay(true));
            window.addEventListener('online', () => setOfflineOverlay(false));
            window.addEventListener('keydown', blockKeysWhileOffline, true);
            if (navigator.onLine === false) setOfflineOverlay(true);
        };

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', initOfflineGuard, { once: true });
        } else {
            initOfflineGuard();
        }
    })();
})();
