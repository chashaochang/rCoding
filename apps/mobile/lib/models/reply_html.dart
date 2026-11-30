import 'dart:convert';
import 'reply_preview_shell.dart';

const maxReplyHtmlBytes = 256 * 1024;
final _htmlStart = RegExp(
  r'^\s*(?:<!doctype\s+html\b[^>]{0,256}>\s*)?<html(?=[\s>])',
  caseSensitive: false,
);
final _htmlEnd = RegExp(r'</html\s*>\s*$', caseSensitive: false);
bool startsHtmlDocument(String source) => _htmlStart.hasMatch(source);
bool completeHtmlDocument(String source) =>
    startsHtmlDocument(source) &&
    _htmlEnd.hasMatch(source) &&
    withinHtmlBudget(source);
bool withinHtmlBudget(String source) =>
    source.isNotEmpty &&
    source.length <= maxReplyHtmlBytes &&
    (source.length <= maxReplyHtmlBytes ~/ 3 ||
        utf8.encode(source).length <= maxReplyHtmlBytes);
bool isHtmlFilePreview(String path, String source) =>
    RegExp(r'\.html?$', caseSensitive: false).hasMatch(path) &&
    withinHtmlBudget(source);

String buildReplyPreviewHtml(
  String source, {
  bool dark = false,
  bool english = false,
}) {
  if (!withinHtmlBudget(source)) throw const FormatException('reply_size');
  return replyPreviewTemplate
      .replaceAll('__REPLY_THEME__', dark ? 'dark' : 'light')
      .replaceFirst('__REPLY_LANG__', english ? 'en' : 'zh')
      .replaceFirst('__REPLY_BASE64__', base64.encode(utf8.encode(source)));
}
