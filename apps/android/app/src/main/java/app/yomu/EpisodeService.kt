package app.yomu

import android.content.Intent
import android.view.KeyEvent
import androidx.core.content.IntentCompat
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.core.content.ContextCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.PlaybackException
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaController
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionToken
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val PREFS = "listening"
private val captures = kotlinx.coroutines.flow.MutableSharedFlow<Pair<String,Int>>(extraBufferCapacity=8)

// Only the service owns the player. A fold, a background activity or the
// article being replaced by its transcript must not restart the stream.
class EpisodeService : MediaSessionService() {
    private var session: MediaSession? = null
    private val handler = Handler(Looper.getMainLooper())
    private val history by lazy { getSharedPreferences(PREFS, MODE_PRIVATE) }
    private val checkpoint = object : Runnable {
        override fun run() {
            session?.player?.let { rememberTime(it) }
            handler.postDelayed(this, 5000)
        }
    }
    private fun rememberTime(player: Player) {
        val id = player.currentMediaItem?.mediaId ?: return
        if (player.playbackState == Player.STATE_IDLE) return
        history.edit().putInt(id, if (player.playbackState == Player.STATE_ENDED) 0 else (player.currentPosition / 1000).toInt()).apply()
    }
    override fun onCreate() {
        super.onCreate()
        val attributes = AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build()
        val p = ExoPlayer.Builder(this).setAudioAttributes(attributes, true)
            .setHandleAudioBecomingNoisy(true).setSeekBackIncrementMs(10000L).setSeekForwardIncrementMs(30000L).build()
        p.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) { if (!isPlaying) rememberTime(p) }
            override fun onPlaybackStateChanged(state: Int) { if (state == Player.STATE_ENDED) rememberTime(p) }
        })
        session = MediaSession.Builder(this, p).setCallback(object:MediaSession.Callback {
            @androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
            override fun onMediaButtonEvent(session:MediaSession,controllerInfo:MediaSession.ControllerInfo,intent:Intent):Boolean {
                val event=IntentCompat.getParcelableExtra(intent, Intent.EXTRA_KEY_EVENT,KeyEvent::class.java)
                if (event?.keyCode!=KeyEvent.KEYCODE_MEDIA_PREVIOUS || !history.getBoolean("headset",false)) return false
                if (event.action==KeyEvent.ACTION_DOWN && event.repeatCount==0) {
                    val key=p.currentMediaItem?.mediaId ?: return false
                    captures.tryEmit(key to (p.currentPosition/1000).toInt().coerceAtLeast(0))
                }
                return true
            }
        }).build()
        handler.post(checkpoint)
    }
    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo) = session
    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        session?.run { rememberTime(player); player.release(); release() }
        session = null
        super.onDestroy()
    }
}

internal class EpisodePlayer(private val app: Context, scope: CoroutineScope, private val lookup: (String) -> Article?, private val clip: (Article, Int) -> Unit, private val save: (String, Int) -> Unit) {
    private val history = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private var controller: MediaController? = null
    private var connect: com.google.common.util.concurrent.ListenableFuture<MediaController>? = null
    val files = EpisodeFiles(app,scope)
    var queue by mutableStateOf(history.getString("queue",null)?.split(",")?.filter { it.isNotEmpty() }.orEmpty())
        private set
    var headset by mutableStateOf(history.getBoolean("headset",false))
        private set
    fun switchCapture() {
        headset=!headset
        history.edit().putBoolean("headset",headset).apply()
    }
    var follow by mutableStateOf(false)
    fun queued() = queue.mapNotNull(lookup)
    private fun setNext(ids:List<String>) {
        queue=ids
        history.edit().putString("queue",ids.joinToString(",")).apply()
    }
    fun schedule(a: Article) {
        if (a.id in queue) setNext(queue-a.id)
        else if (a.id!=id && a.episode!=null) setNext(queue+a.id)
    }
    private fun advance() {
        val next=queued().firstOrNull() ?: return
        start(next)
    }
    var visibleId by mutableStateOf<String?>(null)
    var id by mutableStateOf<String?>(null)
        private set
    var elapsed by mutableIntStateOf(0)
        private set
    var duration by mutableIntStateOf(0)
        private set
    var playing by mutableStateOf(false)
        private set
    var loading by mutableStateOf(false)
        private set
    var error by mutableStateOf(false)
        private set
    var speed by mutableFloatStateOf(history.getFloat("rate",1f))
        private set
    var sleepUntil by mutableLongStateOf(0)
        private set
    private var savedAt = 0L
    private var lastSaved = -1
    private var finishing = false
    private val listener = object : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) { tick() }
        override fun onPlayerError(error: PlaybackException) { this@EpisodePlayer.error = true; loading = false }
    }
    init {
        scope.launch { captures.collect { (key,second) -> if(id==key)lookup(key)?.let {clip(it,second)} } }
        scope.launch {
            while (true) {
                delay(if (playing) 500 else 1200)
                tick()
            }
        }
    }
    private fun tick() {
        val p = controller ?: return
        if (p.currentMediaItem?.mediaId != id || id == null) return
        val wasPlaying = playing
        val ended = p.playbackState == Player.STATE_ENDED
        playing = p.isPlaying
        loading = p.playbackState == Player.STATE_BUFFERING && p.playWhenReady
        if (p.duration > 0) duration = (p.duration / 1000).toInt()
        elapsed = if (ended) 0 else (p.currentPosition / 1000).toInt().coerceAtLeast(0)
        if ((wasPlaying && !playing) || ended || (playing && SystemClock.elapsedRealtime() - savedAt > 30000)) persist()
        if (sleepUntil > 0 && SystemClock.elapsedRealtime() >= sleepUntil) { sleepUntil = 0; p.pause(); return }
        if (ended && !finishing && p.playWhenReady) {
            finishing = true
            val finished = id
            Handler(Looper.getMainLooper()).post {
                if (id == finished && finishing) advance()
            }
        }
    }
    fun persist() {
        val key = id ?: return
        if (lastSaved != elapsed && !error && !loading) {
            history.edit().putInt(key,elapsed).putInt("synced:"+key,elapsed).apply()
            save(key,elapsed)
            lastSaved = elapsed
            savedAt = SystemClock.elapsedRealtime()
        }
    }
    // Another device can advance or rewind a paused episode. Never seek under an active listener.
    fun receivePosition() {
        val a = id?.let(lookup) ?: return
        if (playing || loading || error || lastSaved == -1 || a.played == lastSaved) return
        elapsed = a.played
        lastSaved = a.played
        controller?.seekTo(elapsed * 1000L)
    }
    fun position(a: Article): Int {
        if(id==a.id)return elapsed
        val synced=history.getInt("synced:"+a.id,0)
        return if (synced==a.played) history.getInt(a.id,a.played) else a.played
    }
    fun start(a: Article, from: Int = position(a)) {
        val episode = a.episode ?: return
        if (audioAddress(episode.audio) == null) { error = true;return }
        if (id != a.id) { persist(); lastSaved = -1; savedAt = SystemClock.elapsedRealtime() }
        if (a.id in queue) setNext(queue-a.id)
        finishing = false
        id = a.id
        elapsed = from.coerceAtLeast(0)
        duration = episode.duration ?: 0
        error = false
        loading = true
        fun play(p: MediaController) {
            if (id != a.id) return
            if (p.currentMediaItem?.mediaId == a.id && p.playerError == null) p.seekTo(elapsed * 1000L)
            else {
                val metadata = MediaMetadata.Builder().setTitle(a.title).setArtist(a.source).build()
                val uri=files.path(a)?.let { android.net.Uri.fromFile(it) } ?: android.net.Uri.parse(episode.audio)
                val item = MediaItem.Builder().setMediaId(a.id).setUri(uri).setMediaMetadata(metadata).build()
                p.setMediaItem(item, elapsed * 1000L)
            }
            p.setPlaybackSpeed(speed)
            p.prepare()
            p.play()
        }
        controller?.let { play(it); return }
        val token = SessionToken(app, ComponentName(app, EpisodeService::class.java))
        val future = connect ?: MediaController.Builder(app, token).buildAsync().also { connect = it }
        future.addListener({
            if (connect === future && id == a.id) {
                connect = null
                runCatching { future.get() }.onSuccess { controller = it; it.addListener(listener); play(it) }
                    .onFailure { error = true; loading = false }
            }
        },ContextCompat.getMainExecutor(app))
    }
    fun toggle(a: Article) {
        if (a.id == id && (playing || loading)) controller?.pause() else start(a)
    }
    fun seek(a: Article, time: Int) {
        val next = time.coerceIn(0, (if (id == a.id) duration else a.episode?.duration ?: 0).takeIf { it > 0 } ?: 604800)
        if (a.id == id && controller != null && !error) {
            elapsed = next
            controller?.seekTo(next * 1000L)
            if (!playing) persist()
        } else start(a,next)
    }
    fun rate(value: Float) {
        speed = value
        history.edit().putFloat("rate", value).apply()
        controller?.setPlaybackSpeed(value)
    }
    fun sleep(minutes: Int) { sleepUntil = if (minutes == 0) 0 else SystemClock.elapsedRealtime() + minutes * 60000L }
    fun stop() {
        persist()
        controller?.stop()
        controller?.clearMediaItems()
        follow = false
        id = null
        playing = false
        loading = false
        error = false
        sleepUntil = 0
    }
    suspend fun reset() { stop(); release(); setNext(emptyList()); history.edit().clear().apply(); files.clear() }
    fun release() {
        connect?.let { MediaController.releaseFuture(it) }
        connect = null
        controller?.release()
        controller = null
    }
}
