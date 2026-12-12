#include "common.hpp"
#include <mutex>
#include <csignal>
#ifdef _WIN32
#include <windows.h>
#else
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#include <signal.h>
#endif
using namespace sl;
namespace {
std::mutex output;
void relay(std::string line,bool protocol) {
  if(!line.empty()&&line.back()=='\r')line.pop_back();
  if(line.empty())return;
  std::lock_guard<std::mutex> lock(output);
  if(protocol) { auto j=J::parse(line,nullptr,false); if(j.is_object()&&j.contains("type")){event(j);return;} }
  event({{"type","log"},{"message",line.substr(0,16000)}});
}
std::atomic<bool> parentGone=false;
volatile std::sig_atomic_t interrupted=0;
void interrupt(int){interrupted=1;}
#ifdef _WIN32
std::wstring wide(const std::string& s) { int n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s.data(),int(s.size()),nullptr,0); if(!n&&!s.empty())throw std::runtime_error("Invalid UTF-8 argument"); std::wstring w(n,0); MultiByteToWideChar(CP_UTF8,0,s.data(),int(s.size()),w.data(),n); return w; }
std::wstring quote(const std::string& s) { auto w=wide(s);std::wstring out=L"\"";size_t slashes=0;for(auto c:w){if(c==L'\\'){slashes++;continue;}if(c==L'\"')out.append(slashes*2+1,L'\\');else out.append(slashes,L'\\');slashes=0;out+=c;}out.append(slashes*2,L'\\');return out+L"\""; }
int execute(const std::vector<std::string>& args,const fs::path& cwd,const J& req,bool protocol) {
  SECURITY_ATTRIBUTES sa{sizeof(sa),nullptr,TRUE}; HANDLE rd=nullptr,wr=nullptr;
  if(!CreatePipe(&rd,&wr,&sa,0))throw std::runtime_error("CreatePipe failed");
  SetHandleInformation(rd,HANDLE_FLAG_INHERIT,0);
  HANDLE job=CreateJobObjectW(nullptr,nullptr);
  if(!job){CloseHandle(rd);CloseHandle(wr);throw std::runtime_error("CreateJobObject failed");}
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION ji{};ji.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if(!SetInformationJobObject(job,JobObjectExtendedLimitInformation,&ji,sizeof(ji))){CloseHandle(job);CloseHandle(rd);CloseHandle(wr);throw std::runtime_error("Cannot configure child job");}
  HANDLE input=CreateFileW(L"NUL",GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,&sa,OPEN_EXISTING,0,nullptr);
  STARTUPINFOW si{};si.cb=sizeof(si);si.dwFlags=STARTF_USESTDHANDLES;si.hStdInput=input;si.hStdOutput=wr;si.hStdError=wr;
  PROCESS_INFORMATION pi{};std::wstring command;for(auto& arg:args){if(!command.empty())command+=L' ';command+=quote(arg);}
  bool ok=CreateProcessW(wide(args[0]).c_str(),command.data(),nullptr,nullptr,TRUE,CREATE_NO_WINDOW|CREATE_SUSPENDED,nullptr,cwd.c_str(),&si,&pi);
  CloseHandle(wr);if(input!=INVALID_HANDLE_VALUE)CloseHandle(input);
  if(!ok){CloseHandle(rd);CloseHandle(job);throw std::runtime_error("Cannot start algorithm, Windows error "+std::to_string(GetLastError()));}
  if(!AssignProcessToJobObject(job,pi.hProcess)){TerminateProcess(pi.hProcess,1);CloseHandle(pi.hThread);CloseHandle(pi.hProcess);CloseHandle(rd);CloseHandle(job);throw std::runtime_error("Cannot assign algorithm job");}
  ResumeThread(pi.hThread);CloseHandle(pi.hThread);
  std::thread reader([&]{char buf[4096];DWORD n;std::string pending;while(ReadFile(rd,buf,sizeof(buf),&n,nullptr)&&n){pending.append(buf,n);size_t p;while((p=pending.find('\n'))!=std::string::npos){relay(pending.substr(0,p),protocol);pending.erase(0,p+1);}if(pending.size()>16000){relay(pending,protocol);pending.clear();}}relay(pending,protocol);CloseHandle(rd);});
  bool cancelled=false;
  while(WaitForSingleObject(pi.hProcess,50)==WAIT_TIMEOUT){if(parentGone||interrupted||fs::exists(path(req.at("cancelFile")))){cancelled=true;TerminateJobObject(job,130);break;}}
  WaitForSingleObject(pi.hProcess,INFINITE);DWORD code=1;GetExitCodeProcess(pi.hProcess,&code);CloseHandle(pi.hProcess);CloseHandle(job);reader.join();return cancelled?130:int(code);
}
#else
int execute(const std::vector<std::string>& args,const fs::path& cwd,const J& req,bool protocol) {
  int pipes[2];if(pipe(pipes))throw std::runtime_error("pipe failed");pid_t pid=fork();
  if(pid<0){close(pipes[0]);close(pipes[1]);throw std::runtime_error("fork failed");}
  if(pid==0){setpgid(0,0);close(pipes[0]);dup2(pipes[1],STDOUT_FILENO);dup2(pipes[1],STDERR_FILENO);close(pipes[1]);close(STDIN_FILENO);if(chdir(cwd.c_str()))_exit(126);std::vector<char*> argv;for(auto& a:args)argv.push_back(const_cast<char*>(a.c_str()));argv.push_back(nullptr);execv(argv[0],argv.data());_exit(127);}
  setpgid(pid,pid);close(pipes[1]);std::thread reader([&]{char buf[4096];ssize_t n;std::string pending;while((n=read(pipes[0],buf,sizeof(buf)))>0){pending.append(buf,size_t(n));size_t p;while((p=pending.find('\n'))!=std::string::npos){relay(pending.substr(0,p),protocol);pending.erase(0,p+1);}if(pending.size()>16000){relay(pending,protocol);pending.clear();}}relay(pending,protocol);close(pipes[0]);});
  int status=0;bool cancelled=false;while(waitpid(pid,&status,WNOHANG)==0){if(parentGone||interrupted||fs::exists(path(req.at("cancelFile")))){cancelled=true;kill(-pid,SIGTERM);std::this_thread::sleep_for(std::chrono::milliseconds(150));kill(-pid,SIGKILL);waitpid(pid,&status,0);break;}std::this_thread::sleep_for(std::chrono::milliseconds(50));}kill(-pid,SIGTERM);reader.join();return cancelled?130:WIFEXITED(status)?WEXITSTATUS(status):1;
}
#endif
}
int main(int argc,char** argv) {
  try {
    std::signal(SIGINT,interrupt);std::signal(SIGTERM,interrupt);
    std::map<std::string,std::string> opts;for(int i=1;i+1<argc;i+=2)opts[argv[i]]=argv[i+1];
    const auto request=fs::absolute(path(opts.at("--request")));auto req=read_json(request);
    if(req.at("protocolVersion")!=1)throw std::runtime_error("Unsupported task protocol");
    std::string id=req.at("algorithm");if(id.empty()||id.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789.-")!=std::string::npos)throw std::runtime_error("Invalid algorithm ID");
    auto root=fs::canonical(path(opts.at("--packages")));auto package=fs::canonical(root/id);
    if(package.parent_path()!=root)throw std::runtime_error("Algorithm package escapes package root");
    auto manifest=read_json(package/"algorithm.json");if(manifest.at("id")!=id||manifest.at("protocolVersion")!=1)throw std::runtime_error("Algorithm manifest mismatch");
    auto entry=manifest.at("entrypoints").at(opts.at("--platform"));
    auto resolve=[&](const std::string& name){auto p=fs::canonical(package/path(name));auto rel=p.lexically_relative(package);if(rel.empty()||*rel.begin()=="..")throw std::runtime_error("Algorithm entry escapes package");return utf8(p);};
    std::vector<std::string> args;std::string adapter=manifest.value("adapter","protocol");
    if(entry.is_string()) args.push_back(resolve(entry.get<std::string>()));
    else {args.push_back(resolve(entry.at("executable")));for(auto& v:entry.value("arguments",J::array())){std::string s=v;if(s=="{request}")s=utf8(request);else if(s.starts_with("{package}/"))s=resolve(s.substr(10));args.push_back(s);}}
    if(adapter=="potree-converter") {if(auto configured=std::getenv("POTREE_CONVERTER"))if(*configured)args[0]=utf8(fs::canonical(path(configured)));auto& in=req.at("input");args.insert(args.end(),{in.at("source"),"-o",req.at("output").at("directory"),"--chunkdir",req.at("output").at("chunks"),"--encoding","UNCOMPRESSED"});}
    else if(adapter=="protocol") {if(entry.is_string()){args.push_back("--request");args.push_back(utf8(request));}}
    else throw std::runtime_error("Unknown algorithm adapter: "+adapter);
    check_cancel(req);
    std::thread([]{char c;while(std::cin.get(c)){}parentGone=true;}).detach();
    int code=execute(args,adapter=="potree-converter"?path(args[0]).parent_path():package,req,adapter=="protocol");
    if(code!=0)throw std::runtime_error(code==130?"Task cancelled":"Algorithm exited with code "+std::to_string(code));
    if(adapter=="potree-converter")write_json(path(req.at("resultFile")),{{"protocolVersion",1},{"algorithm",id},{"directory",req.at("output").at("directory")}});
    auto result=read_json(path(req.at("resultFile")));if(result.at("protocolVersion")!=1)throw std::runtime_error("Invalid algorithm result protocol");
    event({{"type","result"},{"resultFile",req.at("resultFile")},{"algorithm",id},{"version",manifest.at("version")}});return 0;
  }catch(const std::exception& e){event({{"type","error"},{"message",e.what()}});return 1;}
}
