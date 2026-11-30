import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../models/auth_config.dart';
import '../models/gateway_event.dart';
import 'gateway_connection_path_tracker.dart';
import 'gateway_connection_quality.dart';
import 'gateway_connection_resolver.dart';
import 'gateway_endpoint.dart';
import 'local_storage_service.dart';

typedef GatewaySocketConnector =
    WebSocketChannel Function(
      Uri uri, {
      Map<String, dynamic>? headers,
      Duration? pingInterval,
      Duration? connectTimeout,
    });

typedef GatewayReconnectDelay = Duration Function(int attempt);

class GatewaySocket {
  GatewaySocket({
    this.resolver = const GatewayConnectionResolver(),
    LocalStorageService? localStorageService,
    this.connectionPathTracker,
    this.connectionQuality,
    this.connector = _defaultConnector,
    this.reconnectDelay = _defaultReconnectDelay,
  }) : localStorageService = localStorageService ?? LocalStorageService();

  static const Duration _connectTimeout = Duration(seconds: 10);
  static const Duration _pingInterval = Duration(seconds: 10);

  final GatewayConnectionResolver resolver;
  final LocalStorageService localStorageService;
  final GatewayConnectionPathTracker? connectionPathTracker;
  final GatewayConnectionQuality? connectionQuality;
  late final String _qualitySocketId = _createViewId('quality');
  GatewayConnectionQuality get _quality =>
      connectionQuality ?? GatewayConnectionQuality.instance;
  final GatewaySocketConnector connector;
  final GatewayReconnectDelay reconnectDelay;
  WebSocketChannel? _channel;
  StreamSubscription<Object?>? _subscription;
  StreamController<GatewayEvent>? _eventController;
  final StreamController<bool> _connectionStateController =
      StreamController<bool>.broadcast();
  Timer? _reconnectTimer;
  _GatewaySocketRequest? _request;
  bool _isConnected = false;
  bool _disposed = false;
  int _connectionGeneration = 0;
  int _reconnectAttempt = 0;

  bool get isConnected => _isConnected;
  Stream<bool> get connectionState => _connectionStateController.stream;
  GatewayConnectionPathTracker get _pathTracker =>
      connectionPathTracker ?? GatewayConnectionPathTracker.instance;

  Stream<GatewayEvent> connect(
    AuthConfig config, {
    String? sessionId,
    bool? includeRaw,
    bool summaryOnly = false,
    String clientType = 'app',
  }) {
    final controller = StreamController<GatewayEvent>();
    if (_disposed) {
      controller.addError(StateError('GatewaySocket has been disposed'));
      unawaited(controller.close());
      return controller.stream;
    }

    final generation = ++_connectionGeneration;
    final previousController = _eventController;
    final previousTransport = _takeTransport();
    _cancelReconnect();
    _reconnectAttempt = 0;
    final previousRequest = _request;
    if (previousRequest != null) {
      _quality.recordSocket(previousRequest.config, _qualitySocketId, false);
    }
    _request = _GatewaySocketRequest(
      config: config,
      sessionId: sessionId,
      includeRaw: includeRaw,
      summaryOnly: summaryOnly,
      clientType: clientType,
      viewId: _createViewId(clientType),
    );
    _eventController = controller;
    _emitConnectionState(false);
    unawaited(
      _replaceConnection(
        previousTransport: previousTransport,
        previousController: previousController,
        controller: controller,
        request: _request!,
        generation: generation,
      ),
    );

    return controller.stream;
  }

  Future<void> reconnect() async {
    final request = _request;
    final controller = _eventController;
    if (_disposed ||
        request == null ||
        controller == null ||
        controller.isClosed) {
      return;
    }

    final generation = ++_connectionGeneration;
    _cancelReconnect();
    _reconnectAttempt = 0;
    final previousTransport = _takeTransport();
    _emitConnectionState(false);
    await _closeTransport(previousTransport);
    if (!_isActive(controller, generation)) {
      return;
    }
    await _connectResolved(controller, request, generation: generation);
  }

  Future<void> _replaceConnection({
    required _GatewaySocketTransport previousTransport,
    required StreamController<GatewayEvent>? previousController,
    required StreamController<GatewayEvent> controller,
    required _GatewaySocketRequest request,
    required int generation,
  }) async {
    await _closeTransport(previousTransport);
    if (previousController != null && !previousController.isClosed) {
      unawaited(previousController.close());
    }
    if (!_isActive(controller, generation)) {
      return;
    }
    await _connectResolved(controller, request, generation: generation);
  }

  Future<void> _connectResolved(
    StreamController<GatewayEvent> controller,
    _GatewaySocketRequest request, {
    required int generation,
  }) async {
    WebSocketChannel? channel;
    try {
      final effectiveConfig = await resolver.resolve(request.config);
      if (!_isActive(controller, generation)) {
        return;
      }
      final clientInstanceId = await localStorageService.loadClientInstanceId();
      if (!_isActive(controller, generation)) {
        return;
      }

      final websocketUri = GatewayEndpoint.buildWebSocketUri(
        effectiveConfig,
        sessionId: request.sessionId,
        includeRaw: request.includeRaw,
        summaryOnly: request.summaryOnly,
        clientType: request.clientType,
        clientInstanceId: clientInstanceId,
        viewId: request.viewId,
      );

      channel = connector(
        websocketUri,
        headers: {'Authorization': 'Bearer ${effectiveConfig.token}'},
        pingInterval: _pingInterval,
        connectTimeout: _connectTimeout,
      );
      if (!_isActive(controller, generation)) {
        await channel.sink.close();
        return;
      }
      _channel = channel;

      await channel.ready;
      if (!_isActive(controller, generation) || !identical(_channel, channel)) {
        await channel.sink.close();
        return;
      }
      _pathTracker.reportSuccess(
        original: request.config,
        effective: effectiveConfig,
      );

      _subscription = channel.stream.listen(
        (event) {
          if (!_isActive(controller, generation) ||
              !identical(_channel, channel)) {
            return;
          }
          try {
            final decoded = jsonDecode(event as String) as Map<String, dynamic>;
            controller.add(GatewayEvent.fromJson(decoded));
          } catch (_) {
            // 单条异常消息不能打断后续实时事件，也不能把健康连接误标为离线。
          }
        },
        onError: (_) {
          _handleTransportClosed(controller, channel!, generation);
        },
        onDone: () {
          _handleTransportClosed(controller, channel!, generation);
        },
        cancelOnError: false,
      );
      _reconnectAttempt = 0;
      _emitConnectionState(true);
    } catch (_) {
      if (channel != null && identical(_channel, channel)) {
        final failedTransport = _takeTransport();
        await _closeTransport(failedTransport);
      } else if (channel != null) {
        await channel.sink.close();
      }
      if (!_isActive(controller, generation)) {
        return;
      }
      _emitConnectionState(false, unexpected: true);
      _scheduleReconnect(controller, generation);
    }
  }

  void _handleTransportClosed(
    StreamController<GatewayEvent> controller,
    WebSocketChannel channel,
    int generation,
  ) {
    if (!_isActive(controller, generation) || !identical(_channel, channel)) {
      return;
    }
    final closedTransport = _takeTransport();
    _emitConnectionState(false, unexpected: true);
    unawaited(_closeTransport(closedTransport));
    _scheduleReconnect(controller, generation);
  }

  void _scheduleReconnect(
    StreamController<GatewayEvent> controller,
    int generation,
  ) {
    final request = _request;
    if (request == null ||
        !_isActive(controller, generation) ||
        _reconnectTimer != null) {
      return;
    }

    final delay = reconnectDelay(_reconnectAttempt);
    _reconnectAttempt += 1;
    _reconnectTimer = Timer(delay, () {
      _reconnectTimer = null;
      if (!_isActive(controller, generation)) {
        return;
      }
      unawaited(_connectResolved(controller, request, generation: generation));
    });
  }

  bool _isActive(StreamController<GatewayEvent> controller, int generation) {
    return !_disposed &&
        !controller.isClosed &&
        identical(_eventController, controller) &&
        generation == _connectionGeneration;
  }

  _GatewaySocketTransport _takeTransport() {
    final transport = _GatewaySocketTransport(
      subscription: _subscription,
      channel: _channel,
    );
    _subscription = null;
    _channel = null;
    return transport;
  }

  Future<void> _closeTransport(_GatewaySocketTransport transport) async {
    await transport.subscription?.cancel();
    await transport.channel?.sink.close();
  }

  void _cancelReconnect() {
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
  }

  String _createViewId(String clientType) {
    final random = Random.secure();
    final suffix = List<int>.generate(
      8,
      (_) => random.nextInt(256),
    ).map((item) => item.toRadixString(16).padLeft(2, '0')).join();
    return '$clientType-${DateTime.now().millisecondsSinceEpoch.toRadixString(36)}-$suffix';
  }

  void _emitConnectionState(
    bool connected, {
    bool force = false,
    bool unexpected = false,
  }) {
    final request = _request;
    if (request != null) {
      _quality.recordSocket(
        request.config,
        _qualitySocketId,
        connected,
        unexpected: unexpected,
      );
    }
    if (!force && _isConnected == connected) {
      return;
    }
    _isConnected = connected;
    if (!_connectionStateController.isClosed) {
      _connectionStateController.add(connected);
    }
  }

  Future<void> dispose() async {
    if (_disposed) {
      return;
    }
    _disposed = true;
    await disconnect();
    await _connectionStateController.close();
  }

  /// 仅当当前连接仍属于指定会话时释放详情传输。
  ///
  /// 快速 A→B 切换时，旧页面的 dispose 可能晚于 B 的 connect；按 sessionId
  /// 做同步校验可以避免旧页面误断新连接，同时在切到空页面时及时释放 A。
  Future<void> disconnectSession(String sessionId) {
    if (_disposed || _request?.sessionId != sessionId) {
      return Future<void>.value();
    }
    return disconnect();
  }

  Future<void> disconnect() async {
    final request = _request;
    if (request != null) {
      _quality.recordSocket(request.config, _qualitySocketId, false);
    }
    _connectionGeneration += 1;
    _cancelReconnect();
    _reconnectAttempt = 0;
    _request = null;
    final transport = _takeTransport();
    final eventController = _eventController;
    _eventController = null;
    _emitConnectionState(false, force: true);
    await _closeTransport(transport);
    if (eventController != null && !eventController.isClosed) {
      unawaited(eventController.close());
    }
  }
}

class _GatewaySocketRequest {
  const _GatewaySocketRequest({
    required this.config,
    required this.sessionId,
    required this.includeRaw,
    required this.summaryOnly,
    required this.clientType,
    required this.viewId,
  });

  final AuthConfig config;
  final String? sessionId;
  final bool? includeRaw;
  final bool summaryOnly;
  final String clientType;
  final String viewId;
}

class _GatewaySocketTransport {
  const _GatewaySocketTransport({
    required this.subscription,
    required this.channel,
  });

  final StreamSubscription<Object?>? subscription;
  final WebSocketChannel? channel;
}

WebSocketChannel _defaultConnector(
  Uri uri, {
  Map<String, dynamic>? headers,
  Duration? pingInterval,
  Duration? connectTimeout,
}) {
  return IOWebSocketChannel.connect(
    uri,
    headers: headers,
    pingInterval: pingInterval,
    connectTimeout: connectTimeout,
  );
}

Duration _defaultReconnectDelay(int attempt) {
  const baseSeconds = [1, 2, 4, 8, 15];
  const maxDelayMilliseconds = 15000;
  final seconds = baseSeconds[min(attempt, baseSeconds.length - 1)];
  final baseMilliseconds = Duration(seconds: seconds).inMilliseconds;
  final maxJitterMilliseconds = max(1, baseMilliseconds ~/ 5);
  final jitterMilliseconds = Random.secure().nextInt(maxJitterMilliseconds + 1);
  return Duration(
    milliseconds: min(
      maxDelayMilliseconds,
      baseMilliseconds + jitterMilliseconds,
    ),
  );
}
