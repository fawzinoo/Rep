(() => {
    const userMarker = '::dialog-user:';
    const anonymousSuffix = '::dialog-anonymous';
    const dialogDataKeyPattern =
        /^(?:(?:u\d+t\d+|conjugau\d+v\d+|auditivau\d+d\d+|lexicu\d+l\d+)(?:LastResult|QuizLockState|DialogAttemptState|TotalSpeedPenalty)|texto(?:\d+|_(?:u\d+t\d+|conjugau\d+v\d+|auditivau\d+d\d+|lexicu\d+l\d+)))$/i;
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

    const dialogUrlStatePattern = /^(?:u\d+t\d+|conjugau\d+v\d+|auditivau\d+d\d+|lexicu\d+l\d+)-(?:state|cooldown)$/i;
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
})();
