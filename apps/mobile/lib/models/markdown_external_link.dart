const maxMarkdownFaviconHosts = 12;
const markdownLinkToneCount = 5;

const _privateHostSuffixes = <String>{
  '.local',
  '.localhost',
  '.internal',
  '.lan',
  '.home',
  '.test',
  '.invalid',
};

class MarkdownLinkIconBudget {
  MarkdownLinkIconBudget({int limit = maxMarkdownFaviconHosts})
    : limit = limit < 0 ? 0 : limit;

  final int limit;
  final Set<String> _hosts = <String>{};

  bool allow(String hostValue) {
    final host = _normalizeHost(hostValue);
    if (host.isEmpty) {
      return false;
    }
    if (_hosts.contains(host)) {
      return true;
    }
    if (_hosts.length >= limit) {
      return false;
    }
    _hosts.add(host);
    return true;
  }
}

class MarkdownExternalLinkModel {
  const MarkdownExternalLinkModel({
    required this.uri,
    required this.host,
    required this.tone,
    this.faviconUri,
  });

  final Uri uri;
  final String host;
  final int tone;
  final Uri? faviconUri;

  static MarkdownExternalLinkModel? tryParse(
    String href, {
    MarkdownLinkIconBudget? iconBudget,
  }) {
    final uri = Uri.tryParse(href.trim());
    if (uri == null ||
        !uri.hasAuthority ||
        (uri.scheme != 'http' && uri.scheme != 'https')) {
      return null;
    }

    final host = _normalizeHost(uri.host);
    if (host.isEmpty) {
      return null;
    }
    final canLoadFavicon =
        _canLoadFavicon(uri, host) && (iconBudget?.allow(host) ?? true);
    return MarkdownExternalLinkModel(
      uri: uri,
      host: host,
      tone: _stableTone(host),
      faviconUri: canLoadFavicon
          ? Uri(scheme: 'https', host: uri.host, path: '/favicon.ico')
          : null,
    );
  }
}

String _normalizeHost(String value) {
  var host = value.trim().toLowerCase();
  if (host.endsWith('.')) {
    host = host.substring(0, host.length - 1);
  }
  if (host.startsWith('www.')) {
    host = host.substring(4);
  }
  return host;
}

bool _isIpv4Host(String host) {
  final segments = host.split('.');
  if (segments.length != 4) {
    return false;
  }
  return segments.every((segment) {
    final value = int.tryParse(segment);
    return value != null && value >= 0 && value <= 255;
  });
}

bool _isPrivateHost(String host) {
  if (!host.contains('.') || host.contains(':')) {
    return true;
  }
  if (_isIpv4Host(host) || host == 'localhost') {
    return true;
  }
  return _privateHostSuffixes.any(host.endsWith);
}

bool _canLoadFavicon(Uri uri, String host) {
  final hasNonDefaultPort = uri.hasPort && uri.port != 443;
  return uri.scheme == 'https' &&
      uri.userInfo.isEmpty &&
      !hasNonDefaultPort &&
      !_isPrivateHost(host);
}

int _stableTone(String host) {
  var hash = 0;
  // 与 Console 使用同一 31 倍哈希，保证同一站点在两端落到同一色调。
  for (final codePoint in host.runes) {
    hash = ((hash * 31) + codePoint) & 0xffffffff;
  }
  return hash % markdownLinkToneCount;
}
