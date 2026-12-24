/* mixbnb.exe: starts the wallet without a console window and stops everything when it ends.
   It contains no wallet code and opens no connection. The wallet is app\src, run by runtime\node.exe. */
#include <windows.h>
#include <wchar.h>

#define TITLE L"mixbnb"
static int fail(const wchar_t *text) { MessageBoxW(NULL, text, TITLE, MB_OK | MB_ICONERROR); return 1; }

int WINAPI wWinMain(HINSTANCE self, HINSTANCE prev, PWSTR args, int show) {
  (void)self; (void)prev; (void)show;
  static wchar_t dir[4096], node[4200], script[4200], cmd[12000];
  DWORD n = GetModuleFileNameW(NULL, dir, 4096);
  wchar_t *slash = n && n < 4096 ? wcsrchr(dir, L'\\') : NULL;
  if (!slash) return fail(L"The folder path is too long. Move the mixbnb folder closer to the drive root.");
  *slash = 0;
  _snwprintf(node, 4199, L"%ls\\runtime\\node.exe", dir);
  _snwprintf(script, 4199, L"%ls\\app\\launcher.mjs", dir);
  if (GetFileAttributesW(node) == INVALID_FILE_ATTRIBUTES || GetFileAttributesW(script) == INVALID_FILE_ATTRIBUTES)
    return fail(L"Some files are missing.\n\nExtract the whole ZIP file, then start mixbnb.exe from the extracted folder.");

  /* one window at a time: a second start brings the first one forward */
  CreateMutexW(NULL, FALSE, L"Local\\mixbnb-window");
  if (GetLastError() == ERROR_ALREADY_EXISTS) {
    HWND w = FindWindowW(NULL, TITLE);
    if (w) { if (IsIconic(w)) ShowWindow(w, SW_RESTORE); SetForegroundWindow(w); }
    return 0;
  }

  /* everything started from here ends with this process, even if it crashes */
  HANDLE job = CreateJobObjectW(NULL, NULL);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit = {0};
  limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (job) SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit, sizeof limit);

  if (args && wcslen(args) > 2000) return fail(L"The command line is too long.");
  _snwprintf(cmd, 11999, L"\"%ls\" \"%ls\" --window %ls", node, script, args ? args : L"");
  STARTUPINFOW si = { .cb = sizeof si };
  PROCESS_INFORMATION pi;
  if (!CreateProcessW(node, cmd, NULL, NULL, FALSE, CREATE_NO_WINDOW | CREATE_SUSPENDED, NULL, dir, &si, &pi))
    return fail(L"Windows did not let mixbnb start runtime\\node.exe.\n\nCheck whether your antivirus blocked it.");
  if (job) AssignProcessToJobObject(job, pi.hProcess);
  ResumeThread(pi.hThread);
  WaitForSingleObject(pi.hProcess, INFINITE);
  DWORD code = 0;
  GetExitCodeProcess(pi.hProcess, &code);
  if (code) return fail(L"The wallet stopped because of an error.\n\nDetails are in %LOCALAPPDATA%\\mixbnb\\mixbnb.log.\nYour wallet file is not affected.");
  return 0;
}
