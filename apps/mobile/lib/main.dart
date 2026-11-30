import 'package:flutter/widgets.dart';

import 'app.dart';
import 'theme/app_system_ui.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  AppSystemUi.enableEdgeToEdge();
  runApp(const RemoteVibeCodingApp());
}
