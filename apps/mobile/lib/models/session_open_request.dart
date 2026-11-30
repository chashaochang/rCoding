class SessionOpenRequest {
  const SessionOpenRequest({
    this.requestId,
    required this.namespaceId,
    required this.sessionId,
    this.resultMarker,
  });

  final String? requestId;
  final String namespaceId;
  final String sessionId;
  final String? resultMarker;

  static SessionOpenRequest? tryParse(Map<dynamic, dynamic>? raw) {
    final namespaceId = raw?['namespaceId']?.toString().trim() ?? '';
    final sessionId = raw?['sessionId']?.toString().trim() ?? '';
    if (namespaceId.isEmpty || sessionId.isEmpty) {
      return null;
    }
    final requestId = raw?['requestId']?.toString().trim();
    final marker = raw?['resultMarker']?.toString().trim();
    return SessionOpenRequest(
      requestId: requestId == null || requestId.isEmpty ? null : requestId,
      namespaceId: namespaceId,
      sessionId: sessionId,
      resultMarker: marker == null || marker.isEmpty ? null : marker,
    );
  }
}
