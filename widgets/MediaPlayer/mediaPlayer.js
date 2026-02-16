import {DingClient} from '../widgetHelper.js';

class MediaPlayerWidget {
  constructor(root) {
    this._root = root;
    this._client = new DingClient({mode: 'widget'});
    this._lastSnapshot = null;
    this._client.onBackendEvent((name, payload) => {
      if (name === 'update')
        this._render(payload);
    });
    this._client.backendRequest('getSnapshot').then(s => {
      if (s) this._render(s);
    }).catch(()=>{});
    this._currentArtId = null;
  }

  async _render(s) {
    this._lastSnapshot = s;

    if (!s || !s.player) {
      this._root.innerHTML = `<div class="mp-empty">No player running</div>`;
      return;
    }

    const percent = s.length > 0
      ? Math.min(100, Math.round(s.position / s.length * 100))
      : 0;

    if (!this._root.querySelector('.mp-main')) {
      this._root.innerHTML = `
        <div class="mp-main">
          <div class="mp-cover" id="mp-cover">
            <div class="mp-nocover" style="display:flex;align-items:center;justify-content:center;font-size:2em;color:#aaa;">?</div>
          </div>
          <div class="mp-info">
            <div class="mp-title"></div>
            <div class="mp-artist"></div>
            <div class="mp-progress">
              <div class="mp-bar"></div>
            </div>
            <div class="mp-meta">
              <span class="mp-time"></span>
              <span class="mp-status"></span>
            </div>
          </div>
        </div>
      `;
    }

    this._root.querySelector('.mp-title').textContent = s.title || '';
    this._root.querySelector('.mp-artist').textContent = s.artist || '';
    this._root.querySelector('.mp-bar').style.width = `${percent}%`;
    this._root.querySelector('.mp-time').textContent =
      `${this._formatTime(s.position/1000000)} / ${this._formatTime(s.length/1000000)}`;
    this._root.querySelector('.mp-status').textContent = s.playbackStatus || '';

    if (s.artId && s.artId !== this._currentArtId) {
      this._currentArtId = s.artId;
      this._loadCover(s.artId);
    }
  }

  async _loadCover(artId) {
    if (this._lastArtId === artId) return;
    this._lastArtId = artId;
    let artUrl = null;
    try {
      artUrl = await this._client.backendRequest('getArt', {artId});
    } catch {}
    
    if (this._lastArtId !== artId) return;
    const coverDiv = this._root.querySelector('#mp-cover');
    if (coverDiv) {
      if (artUrl) {
        coverDiv.innerHTML = `<img src="${this._escapeAttr(artUrl)}" alt="cover" style="max-width:100%;max-height:100%;object-fit:cover;"/>`;
      } else {
        coverDiv.innerHTML = '<div class="mp-nocover" style="display:flex;align-items:center;justify-content:center;font-size:2em;color:#aaa;">?</div>';
      }
    }
  }

  _escapeAttr(str) {
  return String(str || '').replace(/"/g, '&quot;');
  }

  _escape(str) {
    return String(str||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[c]));
  }
  _formatTime(sec) {
    if (!sec || isNaN(sec)) return '0:00';
    const m = Math.floor(sec/60);
    const s = Math.floor(sec%60);
    return `${m}:${s.toString().padStart(2,'0')}`;
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new MediaPlayerWidget(document.getElementById('media-root'));
});
