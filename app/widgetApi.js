/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Shared window.ding API injected into HTML widgets.
 */

export const WIDGET_API =
`(function() {
        if (window.ding)
            return;

    function post(message) {
        try {
            if (!window.webkit ||
                !window.webkit.messageHandlers ||
                !window.webkit.messageHandlers.dingWidget)
                return;

            window.webkit.messageHandlers.dingWidget.postMessage(
                JSON.stringify(message)
            );
        } catch (e) {
            // optional: this is page-side console, not GJS
            console.error('ding: post failed', e);
        }
    }

    // Minimal query param helper no URLSearchParams
    function getQueryParam(qs, key) {
        if (!qs || qs.length <= 1)
            return null;

        if (qs.charAt(0) === '?')
            qs = qs.substring(1);

        var parts = qs.split('&');
        for (var i = 0; i < parts.length; i++) {
            var kv = parts[i].split('=');
            if (kv.length === 2 && kv[0] === key) {
                try {
                    return decodeURIComponent(kv[1]);
                } catch (e) {
                    return kv[1];
                }
            }
        }
        return null;
    }

    // Simple request/response map for getConfig
    var pending = new Map();
    var msgCounter = 1;

    // Derive initial instanceId from URL
    var initialInstanceId = null;
    try {
        var search = (window.location && window.location.search) || '';
        var qid =
            getQueryParam(search, 'dingInstanceId') ||
            getQueryParam(search, 'widgetInstanceId') ||
            getQueryParam(search, 'instanceId');
        if (qid)
            initialInstanceId = qid;
    } catch (e) {
        // ignore, can still set instanceId later if needed
    }

    window.ding = {
        instanceId: initialInstanceId,

        getInstanceId: function() {
            return this.instanceId;
        },

        log: function(message) {
            post({
                type: 'log',
                instanceId: this.instanceId,
                message: String(message),
            });
        },

        saveConfig: function(config) {
            if (!this.instanceId)
                return;
            post({
                type: 'updateConfig',
                instanceId: this.instanceId,
                config: config || {},
            });
        },

        getConfig: function() {
            if (!this.instanceId)
                return Promise.resolve(null);

            var requestId = msgCounter++;
            return new Promise(function(resolve) {
                pending.set(requestId, resolve);
                post({
                    type: 'getConfig',
                    instanceId: window.ding.instanceId,
                    requestId: requestId,
                });
            });
        },
    };

    window.addEventListener('message', function(event) {
        var data = event.data;
        if (!data || data._dingInternal !== true)
            return;

        var requestId = data.requestId;
        var config = data.config;

        var resolver = pending.get(requestId);
        if (resolver) {
            pending.delete(requestId);
            resolver(config);
        }
    });

})();`;
